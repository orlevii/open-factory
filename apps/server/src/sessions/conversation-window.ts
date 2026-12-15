import { type Db, schema } from "@brownie/db";
import { and, eq, isNotNull, lt, max } from "drizzle-orm";
import type { AgentRecord } from "../principals/principal-store.ts";

/**
 * Which messages an agent's Chat and first message read (spec §6.2): the rows of `ownerId` in [from, until). Start over
 * keeps the old messages with main (only events and turns move), so main's Chat starts at its latest Start over and an
 * ex-main reads main's rows between the Start over before it and its own. Any other agent reads all of its own.
 * Null bounds are open.
 */
export type ConversationWindow = { from: Date | null; until: Date | null; ownerId: string };

export async function conversationWindow(
  db: Pick<Db, "select">,
  agent: Pick<AgentRecord, "id" | "kind" | "reportsTo" | "wasMainUntil">,
): Promise<ConversationWindow> {
  const { agents } = schema;
  if (agent.kind === "session" && agent.wasMainUntil) {
    const [prev] = await db
      .select({ at: max(agents.wasMainUntil) })
      .from(agents)
      .where(
        and(
          eq(agents.reportsTo, agent.reportsTo),
          eq(agents.kind, "session"),
          lt(agents.wasMainUntil, agent.wasMainUntil),
        ),
      );
    return { from: prev?.at ?? null, until: agent.wasMainUntil, ownerId: agent.reportsTo };
  }
  if (agent.kind === "session") return { from: null, until: null, ownerId: agent.id };
  // Main (deleted sessions included: their rows stay, and so does the Start over they mark).
  const [last] = await db
    .select({ at: max(agents.wasMainUntil) })
    .from(agents)
    .where(
      and(
        eq(agents.reportsTo, agent.id),
        eq(agents.kind, "session"),
        isNotNull(agents.wasMainUntil),
      ),
    );
  return { from: last?.at ?? null, until: null, ownerId: agent.id };
}
