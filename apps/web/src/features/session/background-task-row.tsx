import type { BackgroundTask, TaskEnded } from "@open-factory/shared";
import { Link } from "@tanstack/react-router";
import { Activity, Bot, CircleAlert, CircleDashed, Ellipsis, SquareTerminal } from "lucide-react";
import { memo } from "react";
import { CopyFailed, useCopy } from "@/components/copy-feedback";
import {
  AdaptiveMenu,
  AdaptiveMenuContent,
  AdaptiveMenuItem,
  AdaptiveMenuTrigger,
} from "@/components/ui/adaptive-menu";
import { Button } from "@/components/ui/button";
import { CommandText, UntrustedProse } from "@/components/untrusted-text";
import { formatTime } from "./format";
import { SubagentProgressLine } from "./subagent-progress-line";

export const TASK_ICON = {
  agent: Bot,
  shell: SquareTerminal,
  monitor: Activity,
  other: CircleDashed,
} as const;

const NOUN: Record<BackgroundTask["kind"], string> = {
  agent: "Subagent",
  shell: "Shell",
  monitor: "Monitor",
  other: "Task",
};

const ENDED_WORD: Record<TaskEnded["outcome"], string> = {
  completed: "Finished",
  failed: "Failed",
  stopped: "Stopped",
};

/** The title: a shell whose description is just its command reads "Shell"; an empty one, the kind's noun. */
export function titleOf(task: Pick<BackgroundTask, "kind" | "description" | "command">): string {
  if (task.kind === "shell" && (task.description === "" || task.description === task.command))
    return NOUN.shell;
  return task.description || NOUN[task.kind];
}

/**
 * One background task (spec §5.3): its kind's icon, a title, the detail in mono or muted, and the start
 * time (or how it ended) on the title line. Ended rows dim and keep their ⋯ menu; there is no Stop.
 */
export const BackgroundTaskRow = memo(function BackgroundTaskRow({
  task,
  agentRef,
  ended,
  live,
  onNavigate,
}: {
  task: BackgroundTask;
  agentRef: string;
  ended?: { outcome: TaskEnded["outcome"]; at: string };
  /** Appended while the popover is open: fades in once (styles.css, `[data-bg-row][data-live]`). */
  live?: boolean;
  /** "View in session" navigated: the popover closes. Agent details passes nothing. */
  onNavigate?: (() => void) | undefined;
}) {
  const Icon = TASK_ICON[task.kind];
  const { state, copy } = useCopy();
  const command = task.command;
  // A shell or monitor copies its stored text (for a ws monitor, the redacted URL), never a re-read of it.
  const copyable = command !== undefined && (task.kind === "shell" || task.kind === "monitor");
  const linked = task.eventSeq !== undefined;
  return (
    <div
      data-task-row=""
      data-bg-row=""
      data-live={live ? "" : undefined}
      data-ended={ended?.outcome}
      className={`group flex min-h-8 min-w-0 items-start gap-2 px-1 py-1.5 pointer-coarse:min-h-10 ${ended ? "text-muted-foreground" : ""}`}
    >
      <Icon aria-hidden="true" className={`mt-0.5 size-4 shrink-0 ${ended ? "opacity-50" : ""}`} />
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        <div className="flex min-w-0 items-baseline gap-2">
          <p className="line-clamp-2 min-w-0 flex-1 text-sm leading-5 font-normal [overflow-wrap:anywhere]">
            <UntrustedProse text={titleOf(task)} />
          </p>
          <span className="shrink-0 text-[0.8125rem] whitespace-nowrap text-muted-foreground tabular-nums">
            {ended ? (
              <>
                {ended.outcome === "failed" && (
                  <CircleAlert
                    aria-hidden="true"
                    className="mr-1 inline size-3.5 align-[-2px] text-destructive"
                  />
                )}
                {`${ENDED_WORD[ended.outcome]} ${formatTime(ended.at)}`}
              </>
            ) : (
              `since ${formatTime(task.startedAt)}`
            )}
          </span>
        </div>
        {task.kind === "shell" && command !== undefined && <CommandText text={command} />}
        {task.kind === "monitor" && command !== undefined && (
          <CommandText text={command} redacted={task.commandRedacted} />
        )}
        {task.kind === "monitor" && task.persistent && !ended && (
          <p className="text-[0.8125rem] leading-[1.125rem] text-muted-foreground">
            Runs until stopped
          </p>
        )}
        {task.kind === "monitor" && !task.persistent && task.endsBy !== undefined && !ended && (
          <p className="text-[0.8125rem] leading-[1.125rem] text-muted-foreground">
            {`Ends by ${formatTime(task.endsBy)}`}
          </p>
        )}
        {task.kind === "agent" && task.subagentType !== undefined && (
          <p className="text-[0.8125rem] leading-[1.125rem] text-muted-foreground [overflow-wrap:anywhere]">
            <UntrustedProse text={task.subagentType} />
          </p>
        )}
        {task.kind === "agent" && task.progress !== undefined && (
          <SubagentProgressLine progress={task.progress} />
        )}
      </div>
      {(copyable || linked) && (
        <>
          {state === "failed" && <CopyFailed className="shrink-0 self-start" />}
          <AdaptiveMenu title="Task actions">
            <AdaptiveMenuTrigger asChild>
              <Button
                type="button"
                variant="ghost"
                size="icon-xs"
                aria-label="Task actions"
                // Always in the tab order: fading in on hover or focus keeps it reachable by keyboard, and
                // on touch it is always shown.
                className="inline-flex size-8 shrink-0 opacity-0 group-focus-within:opacity-100 group-hover:opacity-100 focus-visible:opacity-100 hit-40 relative pointer-coarse:opacity-100"
              >
                <Ellipsis aria-hidden="true" className="size-3.5" />
              </Button>
            </AdaptiveMenuTrigger>
            <AdaptiveMenuContent align="end">
              {copyable && (
                <AdaptiveMenuItem onSelect={() => void copy(command, false)}>
                  Copy command
                </AdaptiveMenuItem>
              )}
              {linked && (
                <AdaptiveMenuItem asChild>
                  <Link
                    onClick={onNavigate}
                    to="/agents/$ref/session"
                    params={{ ref: agentRef }}
                    search={{ event: task.eventSeq }}
                  >
                    View in session
                  </Link>
                </AdaptiveMenuItem>
              )}
            </AdaptiveMenuContent>
          </AdaptiveMenu>
        </>
      )}
    </div>
  );
});
