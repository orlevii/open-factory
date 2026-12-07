import { fromNodeHeaders } from "better-auth/node";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { principalById } from "../principals/principal-store.ts";
import type { Viewer } from "../principals/viewer.ts";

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

/** The one session check: better-auth getSession handles both cookie and Authorization: Bearer. */
export async function getUser(request: FastifyRequest): Promise<RequestUser | null> {
  const session = await request.server.auth.api.getSession({
    headers: fromNodeHeaders(request.headers),
  });
  if (!session) return null;
  const u = session.user as {
    id: string;
    email: string;
    name: string;
    disabledAt?: Date | string | null;
  };
  // S10 §9.4: a disabled user is signed out on every request, even if a session row survived.
  if (u.disabledAt) return null;
  const principal = await principalById(request.server.db, u.id);
  if (!principal) return null;
  request.sessionId = session.session.id;
  return { id: u.id, email: u.email, name: u.name, handle: principal.handle, ref: principal.ref };
}

export async function requireUser(request: FastifyRequest, reply: FastifyReply) {
  const user = await getUser(request);
  if (!user) {
    return reply.code(401).send({ error: { code: "unauthorized", message: "Not signed in" } });
  }
  request.user = user;
}
