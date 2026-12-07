import {
  createProjectBodySchema,
  nameSchema,
  patchProjectBodySchema,
  projectResponseSchema,
  projectsListSchema,
} from "@open-factory/shared";
import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import { z } from "zod";
import { signedInActor } from "../auth/scope.ts";

const params = z.object({ name: nameSchema });

export const projectsRoutes: FastifyPluginAsyncZod = async (app) => {
  app.get("/api/projects", { schema: { response: { 200: projectsListSchema } } }, async (req) => ({
    projects: await app.projects.list(req.viewer),
  }));

  app.post(
    "/api/projects",
    { schema: { body: createProjectBodySchema, response: { 201: projectResponseSchema } } },
    async (req, reply) =>
      reply
        .code(201)
        .send({ project: await app.projects.create(req.body, req.viewer, signedInActor(req)) }),
  );

  app.patch(
    "/api/projects/:name",
    {
      schema: {
        params,
        body: patchProjectBodySchema,
        response: { 200: projectResponseSchema },
      },
    },
    async (req) => ({
      project: await app.projects.update(
        req.params.name,
        req.body.hostPath,
        req.viewer,
        signedInActor(req),
      ),
    }),
  );

  app.delete("/api/projects/:name", { schema: { params } }, async (req, reply) => {
    await app.projects.remove(req.params.name, req.viewer, signedInActor(req));
    return reply.code(204).send();
  });
};
