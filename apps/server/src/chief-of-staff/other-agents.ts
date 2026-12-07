import { type Db, schema } from "@open-factory/db";
import { and, asc, eq, isNull, lt, sql } from "drizzle-orm";

/**
 * The agents a Chief of Staff's welcome counts (spec §8): the live persistent agents its owner may see (a temporary,
 * spawned agent is not one to meet), in creation order, without any Chief of Staff (their own is the one greeting them, and other people's are not theirs to meet). `before` (an ISO
 * instant, kept to the microsecond) counts them as of the welcome's `created_at`, so the starter rows read the same set the welcome was written from.
 */
export async function otherAgents(
  db: Db,
  o: { before?: string; limit?: number } = {},
): Promise<{ handle: string; ref: string }[]> {
  const q = db
    .select({ handle: schema.principals.handle, ref: schema.principals.ref })
    .from(schema.agents)
    .innerJoin(schema.principals, eq(schema.principals.id, schema.agents.id))
    .where(
      and(
        eq(schema.agents.chiefOfStaff, false),
        eq(schema.agents.kind, "persistent"),
        isNull(schema.agents.archivedAt),
        isNull(schema.agents.terminatedAt),
        o.before !== undefined
          ? lt(schema.agents.createdAt, sql`${o.before}::timestamptz`)
          : undefined,
      ),
    )
    .orderBy(asc(schema.agents.createdAt), asc(schema.principals.handle))
    .$dynamic();
  return o.limit !== undefined ? q.limit(o.limit) : q;
}
