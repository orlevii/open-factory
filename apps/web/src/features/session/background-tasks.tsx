import { type AgentSummary, backgroundNoun } from "@open-factory/shared";
import { BackgroundTaskRow } from "./background-task-row";
import type { BackgroundRow } from "./use-background-rows";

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
