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
  return archiveAgent(agent, qc, {
    ...opts,
    as: { kind: "branch", name },
    // The claim starts with the success, so a confirm read for longer than its TTL still hands focus over; and only
    // the branch whose page is open has a Restore button coming (a row menu may end another one).
    onArchived: () => {
      if (window.location.pathname.split("/")[2] === agent.ref) claimRestoreFocus(agent.ref);
    },
  });
}
