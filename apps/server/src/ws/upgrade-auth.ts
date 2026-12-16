import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { ownOrigins } from "../auth/origins.ts";
import { getUser } from "../auth/require-user.ts";

const unauthorized = (reply: FastifyReply) =>
  reply.code(401).send({ error: { code: "unauthorized", message: "Not signed in" } });

const forbidden = (reply: FastifyReply) =>
  reply.code(403).send({ error: { code: "forbidden", message: "Origin not allowed" } });

/**
 * The one WebSocket upgrade check (spec §10, viewport spec §4.1), a `preValidation` hook: a browser's Origin must be
 * one of the server's own (`ownOrigins`; client origins never open sockets), a client with no Origin must send a
 * Bearer token, and the session must be a signed-in human's (`getUser`; an agent's token is no session, so agents
 * never pass). A browser in the shell's cross-site frame has no cookie there, so it opens the socket with a signed
 * upgrade link (spec §4.6), which `getUser` accepts only here: on an upgrade checked without a reply. A browser always
 * sends its own Origin, so a link never stands in for the no-Origin client's Bearer. `untrustedOrigin` is the status
 * an untrusted Origin gets:
 * 401 on `/api/ws`, 403 on the viewport route.
 */
export function checkUpgrade(app: FastifyInstance, opts: { untrustedOrigin?: 401 | 403 } = {}) {
  const allowed = new Set(ownOrigins(app.config));
  return async (request: FastifyRequest, reply: FastifyReply) => {
    const origin = request.headers.origin;
    if (origin !== undefined && !allowed.has(origin))
      return opts.untrustedOrigin === 403 ? forbidden(reply) : unauthorized(reply);
    if (origin === undefined && !/^Bearer\s+\S+/i.test(request.headers.authorization ?? ""))
      return unauthorized(reply);
    const user = await getUser(request);
    if (!user) return unauthorized(reply);
    request.user = user;
  };
}
