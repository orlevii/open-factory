import { schema } from "@brownie/db";
import { eq } from "drizzle-orm";
import type { FastifyInstance } from "fastify";

/**
 * SPIKE T-20 (throwaway): what the framed server UI needs from the server.
 * - frame-ancestors on every response (allowed client origins only)
 * - GET /api/shell: public discovery (allowed origins, contract version)
 * - a fake OIDC "Google-style" sign-in: /api/shell/oauth/start -> provider (refuses frames) -> callback, which mints a
 *   session for the existing user with that email and hands the raw session token to window.opener (same origin).
 * - GET /api/shell/lab/file: a session-gated attachment download, to test downloads from a frame.
 */
export async function shellSpikeRoutes(app: FastifyInstance) {
  const origins = app.config.clientOrigins;
  const provider = process.env.SPIKE_OIDC ?? "";
  const internal = process.env.SPIKE_OIDC_INTERNAL ?? provider;

  app.get("/api/shell", async () => ({ contract: 1, allowedOrigins: origins, name: "Spike" }));

  app.get("/api/shell/oauth/start", async (req, reply) => {
    const state = Math.random().toString(36).slice(2);
    const cb = `${app.config.publicOrigin}/api/shell/oauth/callback`;
    const q = new URLSearchParams({ redirect_uri: cb, state, client_id: "brownie" });
    reply.header(
      "set-cookie",
      `oauth_state=${state}; Path=/api/shell/oauth; HttpOnly; SameSite=Lax; Max-Age=300`,
    );
    return reply.redirect(`${provider}/authorize?${q}`);
  });

  app.get<{ Querystring: { code?: string; state?: string } }>(
    "/api/shell/oauth/callback",
    async (req, reply) => {
      const cookieState = /(?:^|; )oauth_state=([^;]+)/.exec(req.headers.cookie ?? "")?.[1];
      if (!req.query.code || !cookieState || cookieState !== req.query.state)
        return reply.code(400).send("bad state");
      const tok = (await (
        await fetch(`${internal}/token`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ code: req.query.code }),
        })
      ).json()) as { access_token: string };
      const info = (await (
        await fetch(`${internal}/userinfo`, {
          headers: { authorization: `Bearer ${tok.access_token}` },
        })
      ).json()) as { email: string };
      const [u] = await app.db.select().from(schema.users).where(eq(schema.users.email, info.email));
      if (!u) return reply.code(403).send("no such user");
      const ctx = await app.auth.$context;
      const session = await ctx.internalAdapter.createSession(u.id);
      const html = `<!doctype html><title>Signed in</title><p>Signed in. Closing…</p><script>
const t=${JSON.stringify(session.token)};
if(window.opener){window.opener.postMessage({brownie:"oauth-token",token:t},location.origin);window.close();}
else document.body.textContent="No opener: "+(window.name||"");</script>`;
      return reply.type("text/html").send(html);
    },
  );

  app.get("/api/shell/lab/img.svg", async (_req, reply) =>
    reply
      .header("content-type", "image/svg+xml")
      .send('<svg xmlns="http://www.w3.org/2000/svg" width="8" height="8"><rect width="8" height="8" fill="#a52"/></svg>'),
  );

  app.get("/api/shell/lab/file", async (_req, reply) =>
    reply
      .header("content-type", "application/octet-stream")
      .header("content-disposition", 'attachment; filename="lab.txt"')
      .send("hello from the lab file\n"),
  );
}
