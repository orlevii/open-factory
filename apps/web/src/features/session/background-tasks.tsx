import { type AgentSummary, backgroundNoun } from "@open-factory/shared";
import type { RefObject } from "react";
import { Drawer, DrawerContent } from "@/components/ui/drawer";
import { Popover, PopoverAnchor, PopoverContent } from "@/components/ui/popover";
import { useIsMobile } from "@/hooks/use-mobile";
import { BackgroundTaskRow } from "./background-task-row";
import { type BackgroundRow, useBackgroundRows } from "./use-background-rows";

/** The title's id: the popover container's `aria-labelledby` points here. */
export const backgroundTitleId = (agentRef: string) => `background-tasks-title-${agentRef}`;

/**
 * The body of the background tasks popover (spec §5.2, §5.4): a pinned title, the rows in a scroll
 * container, and a pinned footer. The one live region announces "Nothing in flight now" when the last
 * row ends; nothing else in the panel is live.
 */
export function BackgroundTasksPanel({
  agent,
  rows,
  allEnded,
}: {
  agent: AgentSummary;
  rows: BackgroundRow[];
  allEnded: boolean;
}) {
  const handle = `@${agent.handle}`;
  const tasks = rows.map((r) => r.task);
  const base = allEnded
    ? "Nothing in flight now"
    : agent.status === "waiting"
      ? `What ${handle} is waiting on`
      : "Running in background";
  // Ten or more tasks: the title repeats the counts.
  const title = !allEnded && rows.length >= 10 ? `${base} · ${backgroundNoun(tasks)}` : base;
  const crons = agent.background.crons;
  return (
    <div className="flex min-w-0 flex-col">
      <h2
        id={backgroundTitleId(agent.ref)}
        className="px-1 pb-2 text-sm leading-5 font-medium text-foreground"
      >
        {title}
      </h2>
      <div className="flex min-h-0 max-h-[min(24rem,60svh)] flex-col overflow-y-auto overscroll-contain">
        {rows.map((r) => (
          <BackgroundTaskRow
            key={r.task.taskId}
            task={r.task}
            agentRef={agent.ref}
            ended={r.ended}
            live={r.live}
          />
        ))}
      </div>
      <div className="flex flex-col gap-0.5 px-1 pt-2 text-[0.8125rem] leading-[1.125rem] text-muted-foreground">
        {!allEnded && (
          <p>{`Each one wakes ${handle} when it finishes. They stop if the process stops.`}</p>
        )}
        {crons > 0 && <p>{`Also kept awake by ${crons} ${crons === 1 ? "cron" : "crons"}.`}</p>}
      </div>
      <p role="status" aria-live="polite" className="sr-only">
        {allEnded ? "Nothing in flight now" : ""}
      </p>
    </div>
  );
}

/** Where focus goes when the container closes: whatever opened it, else the header's details toggle
 *  (the opener is gone, or the agent was terminated and its trigger left). */
function returnFocus(e: Event, opener: RefObject<HTMLElement | null>, fallbackId: string) {
  e.preventDefault();
  const el = opener.current?.isConnected ? opener.current : document.getElementById(fallbackId);
  el?.focus();
}

/**
 * The container (spec §5.2): a Popover from md up, a bottom Drawer below. There's one controlled
 * `open`, and two triggers in the header (the line and the badge) that set it; `opener` is whichever
 * of them is the anchor now. A press on a trigger while open is the trigger's own toggle, not an
 * outside dismiss.
 */
export function BackgroundTasks({
  agent,
  open,
  onOpenChange,
  opener,
  fallbackFocusId,
}: {
  agent: AgentSummary;
  open: boolean;
  onOpenChange(open: boolean): void;
  opener: RefObject<HTMLElement | null>;
  fallbackFocusId: string;
}) {
  const mobile = useIsMobile();
  const { rows, allEnded } = useBackgroundRows(agent.background, agent.ref, open);
  const panel = <BackgroundTasksPanel agent={agent} rows={rows} allEnded={allEnded} />;
  const labelledBy = backgroundTitleId(agent.ref);
  if (mobile)
    return (
      <Drawer open={open} onOpenChange={onOpenChange}>
        <DrawerContent
          role="dialog"
          aria-labelledby={labelledBy}
          aria-describedby={undefined}
          onCloseAutoFocus={(e) => returnFocus(e, opener, fallbackFocusId)}
          className="px-3"
        >
          {panel}
        </DrawerContent>
      </Drawer>
    );
  return (
    <Popover open={open} onOpenChange={onOpenChange}>
      <PopoverAnchor virtualRef={opener as RefObject<HTMLElement>} />
      <PopoverContent
        align="start"
        role="dialog"
        aria-labelledby={labelledBy}
        collisionPadding={8}
        onInteractOutside={(e) => {
          if ((e.target as Element | null)?.closest?.("[data-background-trigger]"))
            e.preventDefault();
        }}
        onCloseAutoFocus={(e) => returnFocus(e, opener, fallbackFocusId)}
        className="w-80 gap-0 p-2"
      >
        {panel}
      </PopoverContent>
    </Popover>
  );
}
