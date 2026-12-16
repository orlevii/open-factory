import { schema } from "@brownie/db";
import { fromNodeHeaders } from "better-auth/node";
import { and, eq, gt } from "drizzle-orm";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { principalById } from "../principals/principal-store.ts";
import type { Viewer } from "../principals/viewer.ts";
import { verifyLink } from "./signed-link.ts";

export interface RequestUser {
  id: string;
  email: string;
  name: string;
  handle: string;
  ref: string;
}

declare module "fastify" {
  interface FastifyRequest {
    user?: RequestUser;
    /** The login session `getUser` found (a push subscription belongs to one); kept off `user`, which routes return. */
    sessionId?: string;
    /**
     * Who is looking (vis §4.2): the signed-in human. Reading it outside the auth scope (no user) throws, so a lookup
     * never runs without a viewer.
     */
    readonly viewer: Viewer;
  }
}

/** `req.viewer`, built from the signed-in user on each read. */
export function decorateViewer(app: FastifyInstance): void {
  app.decorateRequest("viewer", {
    getter(this: FastifyRequest): Viewer {
      if (!this.user) throw new Error("no signed-in user: req.viewer read outside the auth scope");
      return { kind: "human", userId: this.user.id };
    },
  });
}

/**
 * The one session check: better-auth getSession handles both cookie and Authorization: Bearer. When a session is due
 * for renewal, getSession extends its row and sets a renewed cookie, which goes onto `reply` (added to any cookies it
 * already has); without it the browser drops its cookie 7 days after sign-in while the row lives on. A check with no
 * reply (the WebSocket upgrade) never renews: extending the row there would lose the cookie and leave the next HTTP
 * call nothing to renew.
 *
 * With no session it falls back to a signed link (spec §4.6, `signed-link.ts`): a GET link for a GET or HEAD, an
 * upgrade link only for a WebSocket upgrade checked without `reply`. A link never authorizes a mutating method. The
 * session it names must exist, be unexpired and belong to its user, so signing out ends its links at once.
 */
export async function getUser(
  request: FastifyRequest,
  reply?: FastifyReply,
): Promise<RequestUser | null> {
  const { headers, response: session } = await request.server.auth.api.getSession({
    headers: fromNodeHeaders(request.headers),
    query: { disableRefresh: !reply },
    returnHeaders: true,
  });
  const cookies = headers.getSetCookie();
  if (reply && cookies.length) reply.header("set-cookie", cookies);
  const found = session
    ? {
        user: session.user as { id: string; email: string; name: string; disabledAt?: Date | null },
        sessionId: session.session.id,
      }
    : await linkSession(request, reply);
  if (!found) return null;
  const u = found.user;
  // S10 §9.4: a disabled user is signed out on every request, even if a session row survived.
  if (u.disabledAt) return null;
  const principal = await principalById(request.server.db, u.id);
  if (!principal) return null;
  request.sessionId = found.sessionId;
  return { id: u.id, email: u.email, name: u.name, handle: principal.handle, ref: principal.ref };
}

/** The user and live session a signed link on this request names, else null. */
async function linkSession(request: FastifyRequest, reply: FastifyReply | undefined) {
  const isUpgrade = !reply && request.headers.upgrade?.toLowerCase() === "websocket";
  const link = verifyLink(
    request.server.config.secretKey,
    request.method,
    request.url,
    isUpgrade,
    Date.now(),
  );
  if (!link) return null;
  const [row] = await request.server.db
    .select({
      id: schema.users.id,
      email: schema.users.email,
      name: schema.users.name,
      disabledAt: schema.users.disabledAt,
    })
    .from(schema.sessions)
    .innerJoin(schema.users, eq(schema.users.id, schema.sessions.userId))
    .where(
      and(
        eq(schema.sessions.id, link.sessionId),
        eq(schema.sessions.userId, link.userId),
        gt(schema.sessions.expiresAt, new Date()),
      ),
    );
  return row ? { user: row, sessionId: link.sessionId } : null;
}

export async function requireUser(request: FastifyRequest, reply: FastifyReply) {
  const user = await getUser(request, reply);
  if (!user) {
    return reply.code(401).send({ error: { code: "unauthorized", message: "Not signed in" } });
  }
  request.user = user;
}
