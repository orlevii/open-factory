import { type Db, schema } from "@brownie/db";
import { type AnyColumn, and, desc, eq, isNotNull, lt, type SQL, sql } from "drizzle-orm";
import type { AgentRecord } from "../principals/principal-store.ts";

/**
 * Which messages an agent's Chat and first message read (spec §6.2): the rows of `ownerId` between two Start overs.
 * Start over keeps the old messages with main (only events and turns move), so main's Chat starts after its latest
 * Start over and an ex-main reads main's rows between the Start over before it and its own. Any other agent reads
 * all of its own. `fromId` / `untilId` name the ended sessions (ex-mains) whose Start over is the window's open and
 * close; null is open. A boundary is a database value (`was_main_until` and the `session_reset` marker's seq), never a
 * JS Date, so every reader agrees at the database's microsecond precision.
 */
export type ConversationWindow = {
  fromId: string | null;
  untilId: string | null;
  ownerId: string;
};

export async function conversationWindow(
  db: Pick<Db, "select">,
  agent: Pick<AgentRecord, "id" | "kind" | "reportsTo" | "wasMainUntil">,
): Promise<ConversationWindow> {
  const { agents } = schema;
  if (agent.kind === "session" && agent.wasMainUntil) {
    const [prev] = await db
      .select({ id: agents.id })
      .from(agents)
      .where(
        and(
          eq(agents.reportsTo, agent.reportsTo),
          eq(agents.kind, "session"),
          lt(agents.wasMainUntil, sql`(select was_main_until from agents where id = ${agent.id})`),
        ),
      )
      .orderBy(desc(agents.wasMainUntil))
      .limit(1);
    return { fromId: prev?.id ?? null, untilId: agent.id, ownerId: agent.reportsTo };
  }
  if (agent.kind === "session") return { fromId: null, untilId: null, ownerId: agent.id };
  // Main (deleted sessions included: their rows stay, and so does the Start over they mark).
  const [last] = await db
    .select({ id: agents.id })
    .from(agents)
    .where(
      and(
        eq(agents.reportsTo, agent.id),
        eq(agents.kind, "session"),
        isNotNull(agents.wasMainUntil),
      ),
    )
    .orderBy(desc(agents.wasMainUntil))
    .limit(1);
  return { fromId: last?.id ?? null, untilId: null, ownerId: agent.id };
}

/** A raw column name, or a column or fragment. */
export type Part = string | SQL | AnyColumn;
export const part = (p: Part): SQL => (typeof p === "string" ? sql.raw(p) : sql`${p}`);

/** A message row's columns: its time, and (for a row delivered to the agent) its state and durable delivery mark. */
export type RowParts = { at: Part; state?: Part; seq?: Part };

/**
 * "The row is after the Start over that ended session `endedId` (an agent id expression)."
 * A message belongs to the window it was DELIVERED in: a row delivered past the `session_reset` marker's seq is after
 * it; a row still pending is after it (it is delivered at once in main's fresh first turn); every other row goes by
 * `created_at` against `was_main_until`. Without `state` / `seq` (a row the agent wrote) only `created_at` decides.
 */
export function afterStartOver(endedId: Part, row: RowParts): SQL {
  const ended = part(endedId);
  const at = sql`(select was_main_until from agents where id = ${ended})`;
  const byTime = sql`${part(row.at)} >= ${at}`;
  if (!row.state || !row.seq) return byTime;
  // Looked up by the ended session's ref (unique), not by owner: a later Start over re-keys this marker to the newer ex-main.
  const marker = sql`(select e.seq from session_events e
    where e.type = 'session_reset'
    and e.payload->>'endedSession' = (select ref from principals where id = ${ended}))`;
  return sql`(case
    when ${part(row.seq)} is not null and ${marker} is not null then ${part(row.seq)} > ${marker}
    when ${part(row.seq)} is null and ${part(row.state)} = 'pending' then true
    else ${byTime} end)`;
}

/** "The row is in window `w`" (rows of the owner; the caller has matched the owner column). */
export function inWindow(w: ConversationWindow, row: RowParts): SQL {
  return sql`(${w.fromId ? afterStartOver(sql`${w.fromId}`, row) : sql`true`} and ${
    w.untilId ? sql`not ${afterStartOver(sql`${w.untilId}`, row)}` : sql`true`
  })`;
}
