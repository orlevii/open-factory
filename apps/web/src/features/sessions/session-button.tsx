import type { AgentSummary } from "@brownie/shared";
import { useQueryClient } from "@tanstack/react-query";
import { Archive, GitBranch } from "lucide-react";
import { useId, useState } from "react";
import { Button } from "@/components/ui/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { useKnownHandle } from "@/features/agents/use-agent-index";
import { END_LABEL, SESSION_LABEL, UNAVAILABLE_REASON } from "@/features/sessions/copy";
import { endSession } from "@/features/sessions/lifecycle";
import { openSheet } from "@/features/sheets/sheet-store";
import { cn } from "@/lib/utils";

/**
 * The header's Session button (design §2.5): a ghost button, the glyph and "Session", the size of Configure. On a session
 * it starts a sibling, so the parent is the session's own. "unavailable" (a harness that can't start sessions) keeps the button,
 * `aria-disabled`, with the reason on hover, focus and tap (a tap opens it: touch has no hover).
 */
export function SessionButton({ agent, giveWay }: { agent: AgentSummary; giveWay: string }) {
  const parentRef = agent.session?.parentRef ?? agent.ref;
  const knownParent = useKnownHandle(parentRef);
  // On an agent the parent is itself; on a session its parent, once a cache knows it. Never "…": a cold cache would
  // open the sheet with "@…-pricing" (the menu waits the same way).
  const parentHandle = agent.session ? knownParent : agent.handle;
  const [open, setOpen] = useState(false);
  const reasonId = useId();
  if (!agent.sessions || parentHandle === undefined) return null;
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
          parentRef,
          parentHandle,
        });
      }}
    >
      <GitBranch aria-hidden="true" />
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

/** A live session's End, in Configure's slot (a session has no Configure of its own): the same ghost and `giveWay`. */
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
