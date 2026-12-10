import type { QueryClient } from "@tanstack/react-query";
import { type AgentKey, archiveAgent } from "@/features/agents/lifecycle";

/** Ends a live branch. For now an archive; Task 5 extends it (the confirm for working workers, the ended notice). */
export function endBranch(
  agent: AgentKey,
  qc: QueryClient,
  opts?: { onChanged?: () => void },
): Promise<void> {
  return archiveAgent(agent, qc, opts);
}
