import { type Db, schema } from "@brownie/db";
import { and, asc, eq, inArray, isNull, sql } from "drizzle-orm";
import type { Exec } from "../agents/event-store.ts";
import {
  type AgentRecord,
  agentRecords,
  type Principal,
  principalsByIds,
} from "../principals/principal-store.ts";
import { mentionLookupFor } from "../principals/principal-text.ts";
import type { Viewer } from "../principals/viewer.ts";
import { firstLine } from "../sessions/first-line.ts";
import { firstMessagesOf } from "../sessions/first-message.ts";

/** An agent that is neither archived nor terminated. */
export const liveAgent = and(isNull(schema.agents.archivedAt), isNull(schema.agents.terminatedAt));
/** An agent that isn't terminated: live, or archived (the `archived` option of the reads below). */
const notTerminated = isNull(schema.agents.terminatedAt);

/**
 * Who an agent can see: manager (an agent; a human manager is none of the agents), peers (same manager, agent or human) and reports. Live agents only. Reads
 * run in `tx` when given (S7 §5.7: inside a spawn or terminate transaction). Every read is limited to the agents
 * `viewer` may see (vis §6.2: a Chief of Staff is never another agent's peer).
 */
export class Neighborhood {
  constructor(private readonly db: Db) {}

  /** Each session's first line of its derived first message (spec §3.1.1); "" for one with no message yet. */
  async firstLines(sessionIds: string[]): Promise<Map<string, string>> {
    const first = await firstMessagesOf(this.db, sessionIds);
    return new Map(sessionIds.map((id) => [id, firstLine(first.get(id)?.body ?? "")]));
  }

  async of(
    agentId: string,
    viewer: Viewer,
    tx: Exec = this.db,
    o: { archived: boolean } = { archived: false },
  ): Promise<{
    manager: AgentRecord | null;
    peers: AgentRecord[];
    reports: AgentRecord[];
  }> {
    const [self] = await agentRecords(tx, viewer, eq(schema.agents.id, agentId));
    if (!self) return { manager: null, peers: [], reports: [] };
    const live = o.archived ? notTerminated : liveAgent;
    const order = [asc(schema.agents.displayName), asc(schema.principals.handle)] as const;
    // A human manager has no agent row: `manager` is null.
    const manager =
      (await agentRecords(tx, viewer, and(eq(schema.agents.id, self.reportsTo), live)))[0] ?? null;
    // Peers share the manager, an agent or a human.
    const sameManager = eq(schema.agents.reportsTo, self.reportsTo);
    const peers = (await agentRecords(tx, viewer, and(sameManager, live)).orderBy(...order)).filter(
      (a) => a.id !== agentId,
    );
    const reports = await agentRecords(
      tx,
      viewer,
      and(eq(schema.agents.reportsTo, agentId), live),
    ).orderBy(...order);
    return { manager, peers, reports };
  }

  async all(
    viewer: Viewer,
    tx: Exec = this.db,
    o: { archived: boolean } = { archived: false },
  ): Promise<AgentRecord[]> {
    return agentRecords(tx, viewer, o.archived ? notTerminated : liveAgent).orderBy(
      asc(schema.agents.displayName),
      asc(schema.principals.handle),
    );
  }

  /**
   * Every agent under `agentId` at any depth: a recursive walk down `reports_to` (depth 1 is a direct report), at most
   * 32 levels. Live agents only, or archived ones too with `o.archived`; terminated agents are never included.
   * Sorted by depth, then display name.
   */
  async below(
    agentId: string,
    viewer: Viewer,
    o: { archived: boolean },
  ): Promise<Array<AgentRecord & { depth: number }>> {
    const r = await this.db.execute(sql`
      with recursive down(id, depth) as (
        select id, 1 from agents where reports_to = ${agentId}
        union
        select a.id, down.depth + 1 from down join agents a on a.reports_to = down.id
          where down.depth < 32)
      select id, min(depth) as depth from down group by id`);
    const depths = new Map(
      (r as unknown as { id: string; depth: number }[]).map((x) => [x.id, Number(x.depth)]),
    );
    if (depths.size === 0) return [];
    const rows = await agentRecords(
      this.db,
      viewer,
      and(inArray(schema.agents.id, [...depths.keys()]), o.archived ? notTerminated : liveAgent),
    ).orderBy(asc(schema.agents.displayName), asc(schema.principals.handle));
    return rows
      .map((a) => ({ ...a, depth: depths.get(a.id) ?? 0 }))
      .sort((x, y) => x.depth - y.depth);
  }

  /** The principals of these agents (their ref and current handle) that `viewer` may see, by id. */
  principalsOf(ids: readonly string[], viewer: Viewer): Promise<Map<string, Principal>> {
    return principalsByIds(this.db, ids, viewer);
  }

  /** For rendering stored text as `viewer` (an agent) reads it: one query for every ref in `texts`. */
  mentionLookup(texts: readonly string[], viewer: Viewer) {
    return mentionLookupFor(this.db, texts, viewer);
  }

  async humans(): Promise<{ ref: string; handle: string; name: string }[]> {
    return this.db
      .select({
        ref: schema.principals.ref,
        handle: schema.principals.handle,
        name: schema.users.name,
      })
      .from(schema.users)
      .innerJoin(schema.principals, eq(schema.principals.id, schema.users.id))
      .where(isNull(schema.users.disabledAt))
      .orderBy(asc(schema.users.name), asc(schema.principals.handle));
  }
}
