import { onboardingQuerySchema, onboardingSchema } from "@open-factory/shared";
import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import { signedInUser } from "../auth/scope.ts";

/** Onboarding step 2 (spec §7.5): always the signed-in human's own preview and flag, never anyone else's. */
export const onboardingRoutes: FastifyPluginAsyncZod = async (app) => {
  app.get(
    "/api/onboarding",
    { schema: { querystring: onboardingQuerySchema, response: { 200: onboardingSchema } } },
    async (req) => app.chiefOfStaff.preview(signedInUser(req), req.query),
  );

  app.post("/api/onboarding/skip", async (req, reply) => {
    await app.chiefOfStaff.skip(signedInUser(req).id);
    return reply.code(204).send();
  });
};
