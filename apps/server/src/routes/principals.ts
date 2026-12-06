import {
  normaliseRef,
  principalsQuerySchema,
  principalsResponseSchema,
} from "@open-factory/shared";
import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import { loadPrincipalItems } from "../principals/principal-events.ts";

export const principalsRoutes: FastifyPluginAsyncZod = async (app) => {
  app.get(
    "/api/principals",
    { schema: { querystring: principalsQuerySchema, response: { 200: principalsResponseSchema } } },
    async (req) => {
      const refs = req.query.refs?.flatMap((r) => normaliseRef(r) ?? []);
      const principals =
        refs && !refs.length
          ? []
          : await loadPrincipalItems(app.db, app.configStore, req.viewer, refs && { refs });
      return { principals };
    },
  );
};
