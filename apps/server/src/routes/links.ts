import { mintLinksBodySchema, mintLinksResponseSchema } from "@brownie/shared";
import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import { signedInUser } from "../auth/scope.ts";
import { linkTtlS, signLink } from "../auth/signed-link.ts";
import { ApiError } from "../errors.ts";

const BASE = "http://links.invalid";
/** The WebSocket routes (`ws/route.ts`, `viewports/route.ts`): their links are upgrade links. */
const UPGRADE_PATHS = [/^\/api\/ws$/, /^\/api\/agents\/[^/]+\/viewport$/];

const invalidLink = (url: string) =>
  new ApiError(400, "invalid_link", "Only this server's own /api/ paths can be signed.", { url });

/**
 * The pathname `url` names once a browser has resolved it, if it is a same-origin `/api/` path: checked both as sent
 * and as resolved, so `//host`, `/\host`, an absolute URL, and `..` or `\` steps out of /api/ are all refused.
 */
function apiPathname(url: string): string | null {
  if (!url.startsWith("/api/")) return null;
  let u: URL;
  try {
    u = new URL(url, BASE);
  } catch {
    return null;
  }
  return u.origin === BASE && u.pathname.startsWith("/api/") ? u.pathname : null;
}

/**
 * Spec §4.6: signs a batch of same-origin `/api/` paths for the caller's own login session, so what a browser loads
 * by URL (an image, a download, a WebSocket) works without the cookie. Session only: a link never authorizes a POST,
 * so a link can't mint links that outlive it.
 */
export const linksRoutes: FastifyPluginAsyncZod = async (app) => {
  app.post(
    "/api/links",
    { schema: { body: mintLinksBodySchema, response: { 200: mintLinksResponseSchema } } },
    async (req) => {
      const { id: userId } = signedInUser(req);
      const { sessionId } = req;
      if (!sessionId) throw new Error("no session id: this route is outside the auth scope");
      const now = Date.now();
      const ttlS = linkTtlS(req.body.ttlS);
      const links = req.body.urls.map((url) => {
        const pathname = apiPathname(url);
        if (!pathname) throw invalidLink(url);
        const upgrade = UPGRADE_PATHS.some((re) => re.test(pathname));
        try {
          return signLink(app.config.secretKey, {
            userId,
            sessionId,
            path: url,
            upgrade,
            now,
            ttlS,
          });
        } catch {
          throw invalidLink(url);
        }
      });
      const expiresAt = new Date((Math.floor(now / 1000) + ttlS) * 1000).toISOString();
      return { links, expiresAt };
    },
  );
};
