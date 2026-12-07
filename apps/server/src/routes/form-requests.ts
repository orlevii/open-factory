import { formPickerFeedSchema, formRequestResponseSchema } from "@open-factory/shared";
import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import { z } from "zod";
import { signedInUser } from "../auth/scope.ts";
import { notOpen } from "../forms/form-service.ts";
import { pickerFeed } from "../forms/picker-feed.ts";

const idParams = z.object({ id: z.string().min(1) });

/**
 * Chief of Staff spec §9.4: a form request and its secret picker feed, for its addressee only; anyone else gets the
 * 404 a missing id gets. Human session only: an agent token gets 401 like no auth.
 */
export const formRequestsRoutes: FastifyPluginAsyncZod = async (app) => {
  app.get(
    "/api/form-requests/:id",
    { schema: { params: idParams, response: { 200: formRequestResponseSchema } } },
    async (req) => ({ request: await app.forms.forAddressee(signedInUser(req).id, req.params.id) }),
  );

  // A request that's no longer open has no picker: 409 not_open with its true state, as the answer route gives.
  app.get(
    "/api/form-requests/:id/secrets",
    { schema: { params: idParams, response: { 200: formPickerFeedSchema } } },
    async (req) => {
      const request = await app.forms.forAddressee(signedInUser(req).id, req.params.id);
      if (request.state !== "open") throw notOpen(request.state, request.resolvedAt ?? "");
      return pickerFeed(
        request.fields,
        request.agentRef,
        await app.secrets.list(req.viewer),
        async (ref) => {
          const parsed = await app.configStore.parsed(ref).catch(() => null);
          return parsed && "yaml" in parsed ? (parsed.yaml ?? null) : null;
        },
      );
    },
  );
};
