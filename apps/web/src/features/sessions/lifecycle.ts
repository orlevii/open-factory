import type { AgentSummary } from "@brownie/shared";
import type { QueryClient } from "@tanstack/react-query";
import { archiveAgent } from "@/features/agents/lifecycle";
import { sessionLabel } from "./label";
import { claimRestoreFocus } from "./restore-focus";

/**
 * Ends a live session (design §5.2-5.3): the archive, toasting "Ended <name>" with Undo, or the confirm that names
 * the working workers it would also end. The page changes in place; nothing navigates.
 */
export function endSession(
  agent: Pick<AgentSummary, "ref" | "handle" | "displayName"> & {
    session?: { name: string | null; nameRepeats?: boolean };
  },
  qc: QueryClient,
  opts?: { onChanged?: () => void },
): Promise<void> {
  const name = agent.session
    ? sessionLabel({ ...agent.session, handle: agent.handle })
    : agent.displayName;
  return archiveAgent(agent, qc, {
    ...opts,
    as: { kind: "session", name },
    // The claim starts with the success, so a confirm read for longer than its TTL still hands focus over; and only
    // the session whose page is open has a Restore button coming (a row menu may end another one).
    onArchived: () => {
      if (window.location.pathname.split("/")[2] === agent.ref) claimRestoreFocus(agent.ref);
    },
  });
}
