import {
  codexAttemptResponseSchema,
  codexSignInStatusSchema,
  MSG,
  startCodexSignInBodySchema,
  waitBodySchema,
} from "@open-factory/shared";
import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import { z } from "zod";
import { requireUser } from "../auth/require-user.ts";
import { ApiError } from "../errors.ts";
import type { HarnessRegistry } from "../harnesses/types.ts";

// Spec §14. Mounted under /api/codex-sign-in, never /api/credentials (as claude-sign-in is, D19). Humans only:
// requireUser takes a session, so an agent token is refused before anything runs. Attempts are per user, so another
// human's id is a 404. The attempt view is the device-login's own (the user code only while it is awaiting approval);
// no body is logged and every refusal is a fixed ApiError.

const attemptParams = z.object({ attemptId: z.string().min(1).max(64) });

export const codexSignInRoutes: FastifyPluginAsyncZod<{ harnesses: HarnessRegistry }> = async (
  app,
  { harnesses },
) => {
  app.addHook("onRequest", requireUser);
  const userOf = (req: { user?: { id: string } }) => {
    if (!req.user) throw new Error("requireUser did not set request.user");
    return req.user.id;
  };

  app.get(
    "/api/codex-sign-in",
    { schema: { response: { 200: codexSignInStatusSchema } } },
    async (req) => ({
      available: harnesses.installed("codex"),
      attempt: app.codexSignIn.view(userOf(req)),
    }),
  );

  app.post(
    "/api/codex-sign-in",
    {
      schema: { body: startCodexSignInBodySchema, response: { 200: codexAttemptResponseSchema } },
    },
    async (req) => {
      const userId = userOf(req);
      if (!harnesses.installed("codex"))
        throw new ApiError(503, "sign_in_unavailable", MSG.signInUnavailable);
      const { name, replace } = req.body;
      if (replace !== undefined) {
        const row = await app.credentials.byName(replace);
        if (!row) throw new ApiError(404, "credential_not_found", MSG.credentialDeleted);
        if (row.kind !== "chatgpt") throw new ApiError(409, "sign_in_state", MSG.signInState);
      }
      return {
        attempt: await app.codexSignIn.start(userId, {
          ...(name !== undefined ? { name } : {}),
          ...(replace !== undefined ? { replace } : {}),
        }),
      };
    },
  );

  app.post(
    "/api/codex-sign-in/wait",
    { schema: { body: waitBodySchema, response: { 200: codexAttemptResponseSchema } } },
    async (req) => ({ attempt: await app.codexSignIn.wait(userOf(req), req.body.attemptId) }),
  );

  app.delete(
    "/api/codex-sign-in/:attemptId",
    { schema: { params: attemptParams } },
    async (req, reply) => {
      await app.codexSignIn.cancel(userOf(req), req.params.attemptId);
      return reply.code(204).send();
    },
  );
};
