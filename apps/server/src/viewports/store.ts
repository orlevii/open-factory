import { type Db, schema } from "@open-factory/db";
import { and, asc, eq, isNull, ne } from "drizzle-orm";
import type { RuntimeOfRecord } from "../agents/config-store.ts";

const { agents, principals } = schema;

export type Viewport = { kind: "agent-browser"; port: number };

/**
 * Viewport spec §3.1: an agent's registered viewport, kept in `agents.viewport_*` (state with no history, so no table
 * of its own). `runtimeOf` is the runtime of record by agent ref (agent.yaml): the port check applies to local agents
 * only.
 */
export class ViewportStore {
  constructor(
    private readonly db: Db,
    private readonly runtimeOf: (ref: string) => Promise<RuntimeOfRecord>,
  ) {}

  async get(agentId: string): Promise<Viewport | null> {
    const [row] = await this.db
      .select({ kind: agents.viewportKind, port: agents.viewportPort })
      .from(agents)
      .where(eq(agents.id, agentId));
    return row?.kind === "agent-browser" && row.port !== null
      ? { kind: row.kind, port: row.port }
      : null;
  }

  async upsert(agentId: string, v: Viewport): Promise<void> {
    await this.db
      .update(agents)
      .set({ viewportKind: v.kind, viewportPort: v.port, viewportRegisteredAt: new Date() })
      .where(eq(agents.id, agentId));
  }

  /** Whether the agent's runtime of record is local (its row's ref decides; unknown counts as not local). */
  async isLocal(agentId: string): Promise<boolean> {
    const [row] = await this.db
      .select({ ref: principals.ref })
      .from(principals)
      .where(eq(principals.id, agentId));
    return row !== undefined && (await this.runtimeOf(row.ref)) === "local";
  }

  /** The live (not terminated) local agent other than `exceptAgentId` that holds `port`, if any. */
  async portHolder(port: number, exceptAgentId: string): Promise<string | null> {
    const holders = await this.db
      .select({ id: agents.id, ref: principals.ref })
      .from(agents)
      .innerJoin(principals, eq(principals.id, agents.id))
      .where(
        and(
          eq(agents.viewportPort, port),
          isNull(agents.terminatedAt),
          ne(agents.id, exceptAgentId),
        ),
      )
      .orderBy(asc(agents.id));
    for (const h of holders) if ((await this.runtimeOf(h.ref)) === "local") return h.id;
    return null;
  }

  async clear(agentId: string): Promise<void> {
    await this.db
      .update(agents)
      .set({ viewportKind: null, viewportPort: null, viewportRegisteredAt: null })
      .where(eq(agents.id, agentId));
  }
}
