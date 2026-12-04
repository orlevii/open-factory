import type { AgentDetail, BackgroundTask } from "@open-factory/shared";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect } from "react";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { UntrustedProse } from "@/components/untrusted-text";
import { agentDetailQueryOptions, summaryFromAgentsList } from "@/features/session/api";
import { TASK_ICON, titleOf } from "@/features/session/background-task-row";
import { agentName, canTakeOver, type RefusedTask, useViewport } from "./viewport-context";

const NONE: BackgroundTask[] = [];
const selectTasks = (d: AgentDetail) => d.agent.background.tasks;

/**
 * The agent's live non-ambient background tasks, from its live summary (`live.background`: the runtime
 * leaves ambient tasks out). Only a read of what the agent layout fetched: it never fetches itself.
 */
export function useLiveTasks(agentRef: string): BackgroundTask[] {
  const qc = useQueryClient();
  const { data } = useQuery({
    ...agentDetailQueryOptions(agentRef),
    enabled: false,
    select: selectTasks,
  });
  return data ?? summaryFromAgentsList(qc, agentRef)?.background.tasks ?? NONE;
}

/** Where the confirm was opened: Take over while watching, or Stop and take over… while a plain
 *  takeover waits on the agent's background work. */
export type StopFrom = "watching" | "pausing";

/**
 * Stop and take over (spec §8.4, design 13): a `ConfirmDialog`, because it ends work for good. It lists
 * the server's tasks when a take over was refused with `background_work`, otherwise the live summary's.
 * Confirming sends one `take_over{stopBackground: true}`: from watching it starts a Stop and take over;
 * from this window's own takeover while pausing, the relay upgrades that takeover in place (§4.3), so
 * nothing is handed back first. Cancel drops the refusal.
 *
 * It never sends with no source (the browser isn't connected): its action then only closes it. It never
 * asks to stop no tasks, nor to upgrade a takeover that has stopped pausing: when both lists are
 * empty (a refusal naming none, or the tasks finished while it was open), or a confirm opened while
 * pausing finds this window no longer pausing as the driver (held, ended, moved), it closes without
 * sending anything.
 */
export function StopConfirm({
  from,
  onClose,
  onConfirmed,
  onCloseAutoFocus,
}: {
  from: StopFrom | null;
  onClose(): void;
  /** The take over was sent. */
  onConfirmed(): void;
  /** Where focus goes once it closes (the trigger may be gone by then). */
  onCloseAutoFocus(e: Event): void;
}) {
  const { state, actions, meta } = useViewport();
  const live = useLiveTasks(meta.agent.ref);
  const refused = state.backgroundRefusal?.tasks ?? [];
  const tasks: RefusedTask[] = refused.length > 0 ? refused : live;
  const n = tasks.length;
  const asked = from !== null || state.backgroundRefusal !== undefined;
  const stale = from === "pausing" && !(state.phase === "pausing" && state.you === "driver");
  const open = asked && n > 0 && !stale;
  const name = agentName(meta.agent);
  const { dismissRefusal } = actions;
  useEffect(() => {
    if (!asked || (n > 0 && !stale)) return;
    dismissRefusal();
    onClose();
  }, [asked, n, stale, dismissRefusal, onClose]);
  return (
    <ConfirmDialog
      open={open}
      onOpenChange={(o) => {
        if (o) return;
        actions.dismissRefusal();
        onClose();
      }}
      title={`Stop ${name}'s background work?`}
      body={n === 1 ? "This stops and can't be restarted:" : "These stop and can't be restarted:"}
      detail={
        <>
          <ul className="grid gap-1">
            {tasks.map((t) => (
              <StopRow key={t.taskId} task={t} />
            ))}
          </ul>
          <p className="text-sm text-muted-foreground">{`${name} is told you stopped ${n === 1 ? "it" : "them"} to take over its browser.`}</p>
          <p className="text-sm text-muted-foreground">
            {n === 1
              ? "If its browser was started by this task, the browser stops too."
              : "If its browser was started by one of these, the browser stops too."}
          </p>
        </>
      }
      confirmLabel={`Stop ${n} ${n === 1 ? "task" : "tasks"} and take over`}
      pendingLabel="Stopping…"
      onConfirm={() => {
        // Take over held meanwhile (the connection dropped): the action closes the confirm, sending nothing.
        if (!open || !canTakeOver(state)) return;
        actions.takeOver({ stopBackground: true });
        onConfirmed();
      }}
      onCloseAutoFocus={onCloseAutoFocus}
    />
  );
}

/** A task worded as in the background-tasks popover: its kind's icon and its title. */
function StopRow({ task }: { task: RefusedTask }) {
  const kind = task.kind as BackgroundTask["kind"];
  const Icon = TASK_ICON[kind] ?? TASK_ICON.other;
  return (
    <li className="flex min-w-0 items-start gap-2 text-sm">
      <Icon aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
      <span className="min-w-0 [overflow-wrap:anywhere]">
        <UntrustedProse text={titleOf({ kind, description: task.description })} />
      </span>
    </li>
  );
}
