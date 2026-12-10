import type { AgentSummary } from "@open-factory/shared";
import type { QueryClient } from "@tanstack/react-query";
import { archiveAgent } from "@/features/agents/lifecycle";
import { claimRestoreFocus } from "./restore-focus";

/**
 * Ends a live branch (design §5.2-5.3): the archive, toasting "Ended <name>" with Undo, or the confirm that names
 * the working workers it would also end. The page changes in place; nothing navigates.
 */
export function endBranch(
  agent: Pick<AgentSummary, "ref" | "handle" | "displayName"> & {
    branch?: { name: string | null };
  },
  qc: QueryClient,
  opts?: { onChanged?: () => void },
): Promise<void> {
  const name = agent.branch?.name ?? agent.displayName;
  claimRestoreFocus(agent.ref);
  return archiveAgent(agent, qc, { ...opts, ended: { name } });
}
