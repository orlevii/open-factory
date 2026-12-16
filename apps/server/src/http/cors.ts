import type { FastifyInstance } from "fastify";
import { trustedOrigins } from "../auth/origins.ts";

/**
 * Spike: CORS for the hosted client app. Bearer tokens travel in the Authorization header, so no
 * credentials mode is needed (no Allow-Credentials). Only trusted origins are answered; preflights end here.
 * Registered before the auth scope so an OPTIONS preflight needs no session.
 */
export function registerCors(app: FastifyInstance): void {
  const allowed = new Set(trustedOrigins(app.config));
  // Spike T-20: only allowed client origins (and the server itself) may frame any response.
  app.addHook("onSend", async (_req, reply) => {
    if (reply.getHeader("content-security-policy") === undefined)
      reply.header(
        "content-security-policy",
        `frame-ancestors ${["'self'", ...app.config.clientOrigins].join(" ")}`,
      );
  });
  app.addHook("onRequest", async (request) => {
    if (process.env.SPIKE_TRACE && request.url.startsWith("/api/shell/lab"))
      console.error("TRACE", request.method, request.url.split("?")[0], "cookie:", request.headers.cookie ? "yes" : "no", "site:", request.headers["sec-fetch-site"], "dest:", request.headers["sec-fetch-dest"], "mode:", request.headers["sec-fetch-mode"], "ref:", request.headers.referer ?? "-");
  });
  app.addHook("onRequest", async (request, reply) => {
    const origin = request.headers.origin;
    if (origin === undefined || !allowed.has(origin) || origin === app.config.publicOrigin) return;
    reply.header("access-control-allow-origin", origin);
    reply.header("vary", "Origin");
    reply.header(
      "access-control-expose-headers",
      "set-auth-token, content-disposition, content-length",
    );
    if (request.method === "OPTIONS") {
      reply.header("access-control-allow-methods", "GET, POST, PUT, PATCH, DELETE, HEAD");
      reply.header(
        "access-control-allow-headers",
        request.headers["access-control-request-headers"] ?? "authorization, content-type",
      );
      reply.header("access-control-max-age", "600");
      return reply.code(204).send();
    }
  });
}
