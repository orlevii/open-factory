import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { signedInUser } from "../auth/scope.ts";
import { signLink } from "../auth/signed-link.ts";

/** Spike: `POST /api/links {url}` returns the same GET url (or `/api/ws`) with a 60 s signature for the caller. */
export async function signedLinkRoutes(app: FastifyInstance) {
  app.post("/api/links", async (req, reply) => {
    const body = z
      .object({
        url: z.string().startsWith("/api/"),
        ttl: z.number().int().min(5).max(300).optional(),
      })
      .safeParse(req.body);
    if (!body.success)
      return reply
        .code(400)
        .send({ error: { code: "bad_request", message: "url must start with /api/" } });
    return {
      url: signLink(app.config.secretKey, signedInUser(req).id, body.data.url, body.data.ttl),
    };
  });
}
