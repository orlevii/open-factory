import { sql } from "drizzle-orm";
import type { Exec } from "../agents/event-store.ts";

/**
 * The agent managers above an agent, nearest first (the transitive `reports_to` chain, in the caller's transaction). A
 * human manager ends the chain and isn't in it. At most 32 hops, as `firstHumanUp`: a `reports_to` cycle ends there
 * instead of recursing for ever. Shared by `TaskStore` and `read_session` (A2 §4.4).
 */
export async function managerChain(tx: Exec, agentId: string): Promise<string[]> {
  const r = await tx.execute(sql`
    with recursive up(id, depth) as (
      select reports_to, 1 from agents where id = ${agentId} and reports_to is not null
      union
      select a.reports_to, up.depth + 1 from up join agents a on a.id = up.id
        where a.reports_to is not null and up.depth < 32)
    select id from up where exists (select 1 from agents m where m.id = up.id) order by depth`);
  return (r as unknown as { id: string }[]).map((x) => x.id);
}
