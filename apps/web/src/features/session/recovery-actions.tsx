import type { AgentSummary } from "@open-factory/shared";
import { useQueryClient } from "@tanstack/react-query";
import { FilePlus2, RefreshCcw } from "lucide-react";
import { useId, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { type AgentKey, restartAgentNow, useRestartPending } from "@/features/agents/lifecycle";
import { useRestartHold } from "@/features/agents/restart-hold";
import { focusComposer } from "./composer";
import { NewSessionDialog } from "./new-session-dialog";

/**
 * Restart and Start a new session: the buttons show only while Errored, in place of Compact and
 * Interrupt. Mounted for every status, so an open dialog survives the status frame that a confirmed
 * reset publishes before its response, and can still move focus to the composer when it closes.
 */
export function RecoveryActions({ agent }: { agent: AgentSummary }) {
  const [dialog, setDialog] = useState<{ open: boolean; lastError?: string }>({ open: false });
  const trigger = useRef<HTMLButtonElement>(null);
  const kind = agent.errorKind;
  const errored = agent.status === "errored";
  // A Restart certain to fail isn't offered (Agent details' Runtime says the local runtime is off).
  const canRestart = errored && kind !== "resume_unrecoverable" && !agent.runtimeDisabled;
  const canReset = errored && (kind === "resume" || kind === "resume_unrecoverable");
  // A taken-over agent's Restart and Start a new session are refused until the browser is handed back: held.
  const hold = useRestartHold(agent);
  const holdId = useId();
  return (
    <>
      {canRestart && <RestartButton agent={agent} hold={hold} holdId={holdId} />}
      {(canRestart || canReset) && hold && (
        <span id={holdId} className="sr-only">
          {hold}
        </span>
      )}
      {canReset && (
        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              ref={trigger}
              variant="ghost"
              aria-disabled={hold !== undefined || undefined}
              aria-describedby={hold ? holdId : undefined}
              // The error is kept as it was when opened: the reset clears it before the dialog closes.
              onClick={() => {
                if (!hold) setDialog({ open: true, lastError: agent.lastError });
              }}
            >
              <FilePlus2 aria-hidden="true" />
              <span className="max-md:sr-only">Start a new session</span>
            </Button>
          </TooltipTrigger>
          <TooltipContent className={hold ? undefined : "md:hidden"}>
            {hold ?? "Start a new session"}
          </TooltipContent>
        </Tooltip>
      )}
      <NewSessionDialog
        agent={agent}
        lastError={dialog.lastError}
        open={dialog.open}
        onOpenChange={(open) => setDialog((d) => ({ ...d, open }))}
        onCancelFocus={() => trigger.current?.focus()}
      />
    </>
  );
}

/**
 * aria-disabled "Restarting…" while pending (the S3 Interrupt pattern). `useRestartPending` ends it once
 * the response and the next status frame are both in, or on the next `error` event, so a Restart that
 * fails comes back as "Restart"; the failure is a toast.
 */
function RestartButton({
  agent,
  hold,
  holdId,
}: {
  agent: AgentKey;
  hold: string | undefined;
  holdId: string;
}) {
  const qc = useQueryClient();
  const pending = useRestartPending(agent.ref);
  const label = pending ? "Restarting…" : "Restart";
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button
          variant="ghost"
          aria-disabled={pending || hold !== undefined || undefined}
          aria-describedby={hold ? holdId : undefined}
          onClick={() => {
            if (!pending && !hold)
              void restartAgentNow(agent, qc).then((ok) => {
                if (ok) focusComposer();
              });
          }}
        >
          <RefreshCcw aria-hidden="true" />
          <span className="max-md:sr-only">{label}</span>
        </Button>
      </TooltipTrigger>
      {/* The label is visible from md up, so the tooltip only serves icon-only widths (and a held reason). */}
      <TooltipContent className={hold ? undefined : "md:hidden"}>{hold ?? label}</TooltipContent>
    </Tooltip>
  );
}
