import type { AgentSummary } from "@brownie/shared";
import { useQueryClient } from "@tanstack/react-query";
import { Archive, Plus } from "lucide-react";
import { useId, useState } from "react";
import { Button } from "@/components/ui/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { END_LABEL, SESSION_LABEL, UNAVAILABLE_REASON } from "@/features/sessions/copy";
import { endSession } from "@/features/sessions/lifecycle";
import { openSheet } from "@/features/sheets/sheet-store";
import { cn } from "@/lib/utils";

/**
 * The header's New session button on an agent's main (design §5.1): a ghost button, the plus and "New session", in the slot
 * Configure had. A session's header has End there instead (never a sibling button: a session is started from its agent).
 * "unavailable" (a harness that can't start sessions) keeps the button, `aria-disabled`, with the reason on hover, focus
 * and tap (a tap opens it: touch has no hover).
 */
export function NewSessionButton({ agent, giveWay }: { agent: AgentSummary; giveWay: string }) {
  const [open, setOpen] = useState(false);
  const reasonId = useId();
  if (!agent.sessions || agent.kind === "session") return null;
  const unavailable = agent.sessions === "unavailable";
  const button = (
    <Button
      variant="ghost"
      size="default"
      data-session-button=""
      className={cn(unavailable && "opacity-50", giveWay)}
      aria-disabled={unavailable || undefined}
      aria-describedby={unavailable ? reasonId : undefined}
      onClick={(e) => {
        if (unavailable) {
          // The trigger's own click closes the tooltip: a tap opens it instead.
          e.preventDefault();
          setOpen(true);
          return;
        }
        openSheet({
          kind: "new-session",
          sourceRef: agent.ref,
          sourceHandle: agent.handle,
          parentRef: agent.ref,
          parentHandle: agent.handle,
        });
      }}
    >
      <Plus aria-hidden="true" />
      {SESSION_LABEL}
    </Button>
  );
  if (!unavailable) return button;
  return (
    <>
      <Tooltip open={open} onOpenChange={setOpen}>
        <TooltipTrigger asChild>{button}</TooltipTrigger>
        <TooltipContent>{UNAVAILABLE_REASON}</TooltipContent>
      </Tooltip>
      <span id={reasonId} className="sr-only">
        {UNAVAILABLE_REASON}
      </span>
    </>
  );
}

/** A live session's End, in the slot New session has on main: the same ghost and `giveWay`. */
export function EndButton({
  agent,
  giveWay,
  onChanged,
}: {
  agent: AgentSummary;
  giveWay: string;
  /** After the end and after its Undo: the session holds its own copy of the agent to refresh. */
  onChanged?: () => void;
}) {
  const qc = useQueryClient();
  return (
    <Button
      variant="ghost"
      size="default"
      data-end-session=""
      className={giveWay}
      onClick={() => void endSession(agent, qc, { onChanged })}
    >
      <Archive aria-hidden="true" />
      {END_LABEL}
    </Button>
  );
}
