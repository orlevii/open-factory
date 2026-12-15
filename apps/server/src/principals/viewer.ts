import { schema } from "@brownie/db";
import type { Actor } from "@brownie/shared";
import { and, eq, ne, or, type SQL, sql } from "drizzle-orm";
import { agentActor } from "./agent-actor.ts";
import type { Tx } from "./principal-store.ts";

/** Who is looking: what decides which Chiefs of Staff are visible. */
export type Viewer =
  | { kind: "human"; userId: string }
  | { kind: "agent"; agentId: string; actsFor: string | null }
  | { kind: "system" };

export const SYSTEM: Viewer = { kind: "system" };

/** The user a viewer acts as: a human, or a Chief of Staff for its enabled owner. */
function userOf(v: Viewer): string | null {
  if (v.kind === "human") return v.userId;
  if (v.kind === "agent") return v.actsFor;
  return null;
}

/**
 * A WHERE fragment over `agents`: undefined (no filter) for the system, else a Chief of Staff shows only to its owner
 * and to itself (vis §2: "the viewer is C's owner, or the viewer is C"; itself even while its owner is disabled).
 * One general rule for sessions: a session is visible exactly when its agent (`reports_to`) is, so a Chief of Staff's
 * sessions, its ex-main among them, are its owner's and its own alone.
 */
export function visibleAgents(v: Viewer): SQL | undefined {
  if (v.kind === "system") return undefined;
  const user = userOf(v);
  const self = v.kind === "agent" && v.agentId ? v.agentId : null;
  const { agents } = schema;
  const shown: SQL[] = [ne(agents.chiefOfStaff, true)];
  if (user) shown.push(eq(agents.reportsTo, user));
  const parentShown: SQL[] = [sql`vp.chief_of_staff is not true`];
  if (user) parentShown.push(sql`vp.reports_to = ${user}`);
  if (self) parentShown.push(sql`vp.id = ${self}`);
  const own = and(ne(agents.kind, "session"), shown.length === 1 ? shown[0] : or(...shown)) as SQL;
  const session = and(
    eq(agents.kind, "session"),
    sql`exists (select 1 from agents vp where vp.id = ${agents.reportsTo} and (${sql.join(parentShown, sql` or `)}))`,
  ) as SQL;
  return self ? (or(own, session, eq(agents.id, self)) as SQL) : (or(own, session) as SQL);
}

/** The same for queries that left-join `agents` from `principals`: humans are always visible. */
export function visiblePrincipals(v: Viewer): SQL | undefined {
  const agents = visibleAgents(v);
  if (!agents) return undefined;
  return or(eq(schema.principals.kind, "human"), agents);
}

export async function viewerOfAgent(tx: Tx, agentId: string): Promise<Viewer> {
  const actor = await agentActor(tx, agentId);
  return { kind: "agent", agentId, actsFor: actor.actsFor ?? null };
}

/** A viewer acting for no one: `visibleAgents` gives it `NOT chief_of_staff`. */
const SEES_NO_CHIEF: Viewer = { kind: "agent", agentId: "", actsFor: null };

/**
 * The actor as a viewer: an agent actor already carries its fresh `actsFor`; a human's user id is read from its
 * principal (an actor names a human by ref). Actors are built by the server from the signed-in user or the calling
 * agent, never from input. A ref no human holds (a test's stand-in actor) gives a viewer that is nobody's owner, so it
 * sees no Chief of Staff: fail closed.
 */
export async function viewerOfActor(tx: Tx, actor: Actor): Promise<Viewer> {
  if (actor.kind === "agent") return actorViewer(actor);
  const [row] = await tx
    .select({ id: schema.principals.id })
    .from(schema.principals)
    .where(and(eq(schema.principals.ref, actor.ref), eq(schema.principals.kind, "human")));
  return row ? { kind: "human", userId: row.id } : SEES_NO_CHIEF;
}

/** `viewerOfActor` for an actor that carries its id (the task actor, an agent actor): no read needed. */
export function actorViewer(
  actor: { kind: "agent"; id: string; actsFor?: string } | { kind: "human"; id: string },
): Viewer {
  return actor.kind === "agent"
    ? { kind: "agent", agentId: actor.id, actsFor: actor.actsFor ?? null }
    : { kind: "human", userId: actor.id };
}
