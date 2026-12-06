import { agentResponseSchema, createChiefOfStaffBodySchema } from "@open-factory/shared";
import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import { signedInUser } from "../auth/scope.ts";

/** `POST /api/me/chief-of-staff` (spec §3.2): the signed-in human's own Chief of Staff, never anyone else's. */
export const chiefOfStaffRoutes: FastifyPluginAsyncZod = async (app) => {
  app.post(
    "/api/me/chief-of-staff",
    { schema: { body: createChiefOfStaffBodySchema, response: { 201: agentResponseSchema } } },
    async (req, reply) =>
      reply.code(201).send({ agent: await app.chiefOfStaff.create(signedInUser(req), req.body) }),
  );
};
