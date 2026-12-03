import type { AgentSummary } from "@open-factory/shared";
import { useQueryClient } from "@tanstack/react-query";
import { useId } from "react";
import { Button } from "@/components/ui/button";
import { type AgentKey, restartAgentNow, useRestartPending } from "@/features/agents/lifecycle";
import { useRestartHold } from "@/features/agents/restart-hold";

/** "Restart now" beside a pending restart's status line. aria-disabled "Restarting…" while the restart is
 *  in flight (the Interrupt pattern: focus stays on it). It is a sibling of the status line, never inside it. */
export function RestartNowButton({
  agent,
  className,
}: {
  agent: AgentKey & { takeover?: AgentSummary["takeover"] };
  className?: string;
}) {
  const qc = useQueryClient();
  const pending = useRestartPending(agent.ref);
  // A taken-over agent's restart is refused until the browser is handed back: held, the reason described.
  const hold = useRestartHold(agent);
  const reasonId = useId();
  return (
    <>
      <Button
        variant="ghost"
        size="sm"
        className={className}
        aria-disabled={pending || hold !== undefined || undefined}
        aria-describedby={hold ? reasonId : undefined}
        onClick={() => {
          if (!pending && !hold) void restartAgentNow(agent, qc);
        }}
      >
        {pending ? "Restarting…" : "Restart now"}
      </Button>
      {hold && (
        <span id={reasonId} className="sr-only">
          {hold}
        </span>
      )}
    </>
  );
}
