import {
  createCredentialBodySchema,
  credentialResponseSchema,
  credentialsListSchema,
  nameSchema,
  replaceCredentialValueBodySchema,
} from "@open-factory/shared";
import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import { z } from "zod";
import { signedInActor, signedInUser } from "../auth/scope.ts";

const params = z.object({ name: nameSchema });

export const credentialsRoutes: FastifyPluginAsyncZod = async (app) => {
  app.get(
    "/api/credentials",
    { schema: { response: { 200: credentialsListSchema } } },
    async (req) => ({ credentials: await app.credentials.list(req.viewer) }),
  );

  app.post(
    "/api/credentials",
    { schema: { body: createCredentialBodySchema, response: { 201: credentialResponseSchema } } },
    async (req, reply) => {
      const { id } = signedInUser(req);
      const credential = await app.credentials.create(
        { ...req.body, expiresAt: null, createdBy: id },
        req.viewer,
      );
      // I3 §5.4: a successful paste or API-key add ends the caller's sign-in attempt.
      app.signIn.endFor(id);
      return reply.code(201).send({ credential });
    },
  );

  app.put(
    "/api/credentials/:name/value",
    {
      schema: {
        params,
        body: replaceCredentialValueBodySchema,
        response: { 200: credentialResponseSchema },
      },
    },
    async (req) => ({
      credential: await app.credentials.replace(req.params.name, req.body.value, req.viewer),
    }),
  );

  app.post(
    "/api/credentials/:name/verify",
    { schema: { params, response: { 200: credentialResponseSchema } } },
    async (req) => ({ credential: await app.credentials.reverify(req.params.name, req.viewer) }),
  );

  app.delete("/api/credentials/:name", { schema: { params } }, async (req, reply) => {
    await app.credentials.remove(req.params.name, req.viewer, signedInActor(req));
    return reply.code(204).send();
  });
};
