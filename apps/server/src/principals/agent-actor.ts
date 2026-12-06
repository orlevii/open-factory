import { schema } from "@open-factory/db";
import type { Actor } from "@open-factory/shared";
import { eq } from "drizzle-orm";
import type { Tx } from "./principal-store.ts";

/**
 * The agent as an actor, read fresh. `actsFor` is the owner's user id only for a Chief of Staff whose owner is
 * enabled right now: "the owner may" lives here, so a disabled owner's Chief of Staff drops to a plain agent.
 */
export async function agentActor(
  tx: Tx,
  agentId: string,
): Promise<Extract<Actor, { kind: "agent" }>> {
  const [row] = await tx
    .select({
      handle: schema.principals.handle,
      ref: schema.principals.ref,
      chiefOfStaff: schema.agents.chiefOfStaff,
      ownerId: schema.users.id,
      ownerDisabledAt: schema.users.disabledAt,
    })
    .from(schema.agents)
    .innerJoin(schema.principals, eq(schema.principals.id, schema.agents.id))
    .leftJoin(schema.users, eq(schema.users.id, schema.agents.reportsTo))
    .where(eq(schema.agents.id, agentId));
  if (!row) throw new Error(`No agent ${agentId}`);
  const actsFor = row.chiefOfStaff && row.ownerId && !row.ownerDisabledAt ? row.ownerId : undefined;
  return {
    kind: "agent",
    id: agentId,
    ref: row.ref,
    handle: row.handle,
    ...(actsFor ? { actsFor } : {}),
    ...(row.chiefOfStaff ? { chiefOfStaff: true as const } : {}),
  };
}
