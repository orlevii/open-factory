import { schema } from "@open-factory/db";
import { and, eq, inArray, isNotNull } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import type { Exec } from "../agents/event-store.ts";

const { agents } = schema;

/** Where a row meant for `agentId` goes: to itself, or (an archived branch) to its parent, marked with the branch. */
export type DeliveryTarget = { toId: string; redirectedFrom?: string };

/**
 * B3 §8.3: the one resolver of the router, the task notifier's recipient set and the scheduler's firing. An archived
 * branch whose parent is live gives its parent (`reports_to`), with the branch as `redirectedFrom`. Anything else gives
 * itself: a live agent, any other ended agent, a deleted branch (B3 §8.5: gone, never its parent's) and a branch whose
 * parent is archived too, which keep today's archived handling (refused, no task rows, schedule skipped; Q74). Callers that lock agent rows lock the parent with the
 * branch first (`parentsOfBranches`), so the answer holds until their commit.
 */
export async function deliveryTarget(tx: Exec, agentId: string): Promise<DeliveryTarget> {
  const parent = alias(agents, "parent");
  const [r] = await tx
    .select({
      kind: agents.kind,
      archivedAt: agents.archivedAt,
      terminatedAt: agents.terminatedAt,
      deletedAt: agents.deletedAt,
      parentId: parent.id,
      parentArchivedAt: parent.archivedAt,
      parentTerminatedAt: parent.terminatedAt,
    })
    .from(agents)
    .leftJoin(parent, eq(parent.id, agents.reportsTo))
    .where(eq(agents.id, agentId));
  if (
    r?.kind === "branch" &&
    r.archivedAt &&
    !r.terminatedAt &&
    !r.deletedAt &&
    r.parentId &&
    !r.parentArchivedAt &&
    !r.parentTerminatedAt
  )
    return { toId: r.parentId, redirectedFrom: agentId };
  return { toId: agentId };
}

/**
 * The parents of the branches among `ids` (a branch's `reports_to` never changes), read before a caller locks agent
 * rows, so it can lock each parent in the same statement as its branch.
 */
export async function parentsOfBranches(tx: Exec, ids: readonly string[]): Promise<string[]> {
  if (!ids.length) return [];
  const rows = await tx
    .select({ parentId: agents.reportsTo })
    .from(agents)
    .where(
      and(inArray(agents.id, [...ids]), eq(agents.kind, "branch"), isNotNull(agents.reportsTo)),
    );
  return [...new Set(rows.map((r) => r.parentId))];
}

/**
 * The redirects of the archived agents among `ids`: branch id → live parent id (`deliveryTarget` for each). The task
 * notifier's recipient set adds these to its live agents.
 */
export async function redirectsOf(
  tx: Exec,
  ids: readonly string[],
): Promise<ReadonlyMap<string, string>> {
  const out = new Map<string, string>();
  for (const id of new Set(ids)) {
    const d = await deliveryTarget(tx, id);
    if (d.redirectedFrom) out.set(id, d.toId);
  }
  return out;
}
