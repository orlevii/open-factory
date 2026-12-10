import type { AgentSummary } from "@open-factory/shared";
import { useQueryClient } from "@tanstack/react-query";
import { Archive, GitBranch } from "lucide-react";
import { useId, useState } from "react";
import { Button } from "@/components/ui/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { useKnownHandle } from "@/features/agents/use-agent-index";
import { BRANCH_LABEL, BRANCHING_UNAVAILABLE, END_LABEL } from "@/features/branches/copy";
import { endBranch } from "@/features/branches/lifecycle";
import { openSheet } from "@/features/sheets/sheet-store";
import { cn } from "@/lib/utils";

/**
 * The header's Branch button (design §2.5): a ghost button, the glyph and "Branch", the size of Configure. On a branch
 * it starts a sibling, so the parent is the branch's own. "unavailable" (a harness that can't branch) keeps the button,
 * `aria-disabled`, with the reason on hover, focus and tap (a tap opens it: touch has no hover).
 */
export function BranchButton({ agent, giveWay }: { agent: AgentSummary; giveWay: string }) {
  const parentRef = agent.branch?.parentRef ?? agent.ref;
  const knownParent = useKnownHandle(parentRef);
  // On an agent the parent is itself; on a branch its parent, once a cache knows it. Never "…": a cold cache would
  // open the sheet with "@…-pricing" (the menu waits the same way).
  const parentHandle = agent.branch ? knownParent : agent.handle;
  const [open, setOpen] = useState(false);
  const reasonId = useId();
  if (!agent.branching || parentHandle === undefined) return null;
  const unavailable = agent.branching === "unavailable";
  const button = (
    <Button
      variant="ghost"
      size="default"
      data-branch-button=""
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
          kind: "new-branch",
          sourceRef: agent.ref,
          sourceHandle: agent.handle,
          parentRef,
          parentHandle,
        });
      }}
    >
      <GitBranch aria-hidden="true" />
      {BRANCH_LABEL}
    </Button>
  );
  if (!unavailable) return button;
  return (
    <>
      <Tooltip open={open} onOpenChange={setOpen}>
        <TooltipTrigger asChild>{button}</TooltipTrigger>
        <TooltipContent>{BRANCHING_UNAVAILABLE}</TooltipContent>
      </Tooltip>
      <span id={reasonId} className="sr-only">
        {BRANCHING_UNAVAILABLE}
      </span>
    </>
  );
}

/** A live branch's End, in Configure's slot (a branch has no Configure of its own): the same ghost and `giveWay`. */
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
      data-end-branch=""
      className={giveWay}
      onClick={() => void endBranch(agent, qc, { onChanged })}
    >
      <Archive aria-hidden="true" />
      {END_LABEL}
    </Button>
  );
}
