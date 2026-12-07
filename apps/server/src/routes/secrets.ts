import {
  createSecretBodySchema,
  patchSecretBodySchema,
  replaceSecretValueBodySchema,
  secretKeyParamsSchema,
  secretSummarySchema,
  secretsListSchema,
} from "@open-factory/shared";
import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import { z } from "zod";
import { signedInActor } from "../auth/scope.ts";

const one = z.object({ secret: secretSummarySchema });

/** Secrets by permanent key (spec §11). Values are write-only: no response carries one. */
export const secretsRoutes: FastifyPluginAsyncZod = async (app) => {
  app.get("/api/secrets", { schema: { response: { 200: secretsListSchema } } }, async (req) => ({
    secrets: await app.secrets.list(req.viewer),
  }));

  app.post(
    "/api/secrets",
    { schema: { body: createSecretBodySchema, response: { 201: one } } },
    async (req, reply) =>
      reply.code(201).send({ secret: await app.secrets.create(req.body, req.viewer) }),
  );

  app.patch(
    "/api/secrets/:key",
    {
      schema: {
        params: secretKeyParamsSchema,
        body: patchSecretBodySchema,
        response: { 200: one },
      },
    },
    async (req) => ({
      secret: await app.secrets.setDisplayName(
        req.params.key,
        req.body.displayName,
        req.viewer,
        signedInActor(req),
      ),
    }),
  );

  app.put(
    "/api/secrets/:key/value",
    {
      schema: {
        params: secretKeyParamsSchema,
        body: replaceSecretValueBodySchema,
        response: { 200: one },
      },
    },
    async (req) => ({
      secret: await app.secrets.replaceValue(req.params.key, req.body.value, req.viewer),
    }),
  );

  app.delete(
    "/api/secrets/:key",
    { schema: { params: secretKeyParamsSchema } },
    async (req, reply) => {
      await app.secrets.remove(req.params.key, signedInActor(req));
      return reply.code(204).send();
    },
  );
};
