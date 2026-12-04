import type { FastifyInstance, FastifyRequest, onRequestHookHandler } from "fastify";
import { isApiPath } from "../static.ts";
import { type RequestUser, requireUser } from "./require-user.ts";

/**
 * C2: the API routes anyone may call, signed in or not. This is what was public before auth moved into one place:
 * the health check, better-auth's own routes (sign-in, sign-up, sign-out, the session) and whether sign-up is open.
 * The web build's files (outside `/api`) are public too. A GET's HEAD twin goes with it.
 */
export const PUBLIC_ROUTES: readonly { url: string; methods: readonly string[] }[] = [
  { url: "/api/status", methods: ["GET"] },
  { url: "/api/auth/*", methods: ["GET", "POST"] },
  { url: "/api/auth/sign-up-state", methods: ["GET"] },
];

/**
 * How a route is reached: `public` (the allow-list), `upgrade` (a WebSocket route: its own upgrade check reads the
 * Origin first, then the session, viewport spec §4.1), or `session` (a signed-in human, checked before anything else).
 */
export type RouteAccess = "public" | "session" | "upgrade";

export interface RouteEntry {
  method: string;
  url: string;
  access: RouteAccess;
}

declare module "fastify" {
  interface FastifyInstance {
    /** Every route the app registered, with how it is reached (C2). */
    routeTable: readonly RouteEntry[];
  }
}

const isPublic = (method: string, url: string): boolean =>
  !isApiPath(url) ||
  PUBLIC_ROUTES.some(
    (p) => p.url === url && p.methods.includes(method === "HEAD" ? "GET" : method),
  );

/**
 * The one auth scope (C2): every route registered after this, in any plugin, needs a signed-in human (`requireUser`,
 * an `onRequest` hook ahead of the route's own, so 401 comes before validation's 400), unless it is on the allow-list
 * or is a WebSocket route. A route reads its human with `signedInUser`.
 */
export function authScope(app: FastifyInstance): void {
  const table: RouteEntry[] = [];
  app.decorate("routeTable", table);
  app.addHook("onRoute", (route) => {
    const methods = [route.method].flat();
    const access = (m: string): RouteAccess =>
      route.websocket ? "upgrade" : isPublic(m, route.url) ? "public" : "session";
    for (const m of methods) table.push({ method: m, url: route.url, access: access(m) });
    if (methods.some((m) => access(m) === "session")) {
      if (methods.some((m) => access(m) !== "session"))
        throw new Error(`route ${route.url}: its methods must all be public or all need a session`);
      const own = route.onRequest ? [route.onRequest].flat() : [];
      // A GET's HEAD twin is built from the GET's options, the check already in them.
      if (!own.includes(requireUser as onRequestHookHandler))
        route.onRequest = [requireUser as onRequestHookHandler, ...own];
    }
  });
}

/** The signed-in human of a route in the auth scope. */
export function signedInUser(req: Pick<FastifyRequest, "user">): RequestUser {
  if (!req.user) throw new Error("no signed-in user: this route is outside the auth scope");
  return req.user;
}
