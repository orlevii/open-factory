import type { Actor } from "@brownie/shared";
import type { FastifyInstance, FastifyRequest, onRequestHookHandler } from "fastify";
import { isApiPath } from "../static.ts";
import { decorateViewer, type RequestUser, requireUser } from "./require-user.ts";

/**
 * C2: the API routes anyone may call, signed in or not. This is what was public before auth moved into one place:
 * the health check, better-auth's own routes (sign-in, sign-up, sign-out, the session) and whether sign-up is open.
 * A GET's HEAD twin goes with it. The web build's files are public too, known by the stamp `@fastify/static` puts on
 * each file's route; any other route, inside `/api` or not, needs a session.
 */
export const PUBLIC_ROUTES: readonly { url: string; methods: readonly string[] }[] = [
  { url: "/api/status", methods: ["GET"] },
  { url: "/api/auth/*", methods: ["GET", "POST"] },
  { url: "/api/auth/sign-up-state", methods: ["GET"] },
  /** Shell discovery (spec §5.2): public, any origin; everything in it is public anyway. */
  { url: "/api/shell", methods: ["GET"] },
  /** Claiming an add code (spec §5.3): the code is the credential; CORS only for the allowed apps (`http/cors.ts`). */
  { url: "/api/shell/claim", methods: ["POST"] },
  /** The team icon (spec §4.4): the favicon and the hash URLs, public like the name beside them. */
  { url: "/api/team/icon.png", methods: ["GET"] },
  { url: "/api/team/icon/:file", methods: ["GET"] },
  { url: "/api/team/maskable/:file", methods: ["GET"] },
  /** The installed app's manifest (spec §4.5): named for the team, fetched without credentials. */
  { url: "/manifest.webmanifest", methods: ["GET"] },
];

/**
 * How a route is reached: `public` (the allow-list), `static` (a file of the web build), `upgrade` (a WebSocket route: its own upgrade check reads the
 * Origin first, then the session, viewport spec §4.1), or `session` (a signed-in human, checked before anything else).
 */
export type RouteAccess = "public" | "static" | "session" | "upgrade";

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
  PUBLIC_ROUTES.some(
    (p) => p.url === url && p.methods.includes(method === "HEAD" ? "GET" : method),
  );

/**
 * The one auth scope (C2): every route registered after this, in any plugin, needs a signed-in human (`requireUser`,
 * an `onRequest` hook ahead of the route's own, so 401 comes before validation's 400), unless it is on the allow-list
 * or is a WebSocket route. A route reads its human with `signedInUser`, and its viewer with `req.viewer`.
 */
export function authScope(app: FastifyInstance): void {
  const table: RouteEntry[] = [];
  app.decorate("routeTable", table);
  decorateViewer(app);
  app.addHook("onRoute", (route) => {
    const methods = [route.method].flat();
    // `@fastify/static` stamps each file route with the folder it serves from (`wildcard: false`, static.ts).
    const webFile =
      !isApiPath(route.url) &&
      (route.config as { rootPath?: unknown } | undefined)?.rootPath !== undefined;
    const access = (m: string): RouteAccess =>
      route.websocket
        ? "upgrade"
        : webFile
          ? "static"
          : isPublic(m, route.url)
            ? "public"
            : "session";
    for (const m of methods) table.push({ method: m, url: route.url, access: access(m) });
    if (methods.some((m) => access(m) === "session")) {
      if (methods.some((m) => access(m) !== "session"))
        throw new Error(`route ${route.url}: its methods must all be open or all need a session`);
      const own = route.onRequest ? [route.onRequest].flat() : [];
      // Once per route: a GET's HEAD twin gets its own onRoute call; never the check twice.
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

/** The signed-in human as the actor of a service write (a human's write records no action, spec §6.2). */
export function signedInActor(
  req: Pick<FastifyRequest, "user">,
): Extract<Actor, { kind: "human" }> {
  const { ref, handle } = signedInUser(req);
  return { kind: "human", ref, handle };
}
