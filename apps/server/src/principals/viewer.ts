import { schema } from "@open-factory/db";
import { eq, ne, or, type SQL } from "drizzle-orm";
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

/** A WHERE fragment over `agents`: undefined (no filter) for the system, else a Chief of Staff shows only to its owner. */
export function visibleAgents(v: Viewer): SQL | undefined {
  if (v.kind === "system") return undefined;
  const user = userOf(v);
  const notCos = ne(schema.agents.chiefOfStaff, true);
  return user ? or(notCos, eq(schema.agents.reportsTo, user)) : notCos;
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
