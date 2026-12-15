import {
  type AgentSummary,
  ApiError,
  type RestartStatus,
  type ServerMessage,
} from "@brownie/shared";
import type { QueryClient } from "@tanstack/react-query";
import { useSyncExternalStore } from "react";
import { z } from "zod";
import { notify } from "@/components/ui/toaster";
import * as api from "@/features/agents/api";
import { restartOutcomeText, showRestartConfirm } from "@/features/agents/restart-confirm";
import { agentConfigQueryOptions } from "@/features/config/api";
import { agentDetailQueryOptions, postRestart } from "@/features/session/api";
import { showArchiveConfirm } from "@/features/sessions/archive-confirm";
import { endedToast } from "@/features/sessions/copy";

/**
 * An agent's lifecycle actions (U4 §6.5): Archive and Restore. They run from
 * menus that are gone by the time the server answers, so each toasts its outcome (§10.2), except a
 * Restore whose control is still on screen (`inline`), which hands its failure back instead.
 */

/** The server's reason, or the network's. */
export const reason = (err: unknown) =>
  err instanceof ApiError ? err.message : "can't reach the server.";

/** One request per agent and action at a time: a second call while one is in flight sends nothing
 *  and resolves with the first one's result (an inline Restore overlapping a menu Restore reports
 *  that restore's outcome, never a success it didn't see). */
const inFlight = new Map<string, Promise<unknown>>();
function once<T>(key: string, run: () => Promise<T>): Promise<T> {
  const running = inFlight.get(key);
  if (running) return running as Promise<T>;
  const p = run().finally(() => inFlight.delete(key));
  inFlight.set(key, p);
  return p;
}

/** What the lifecycle actions need of an agent: its ref keys requests and caches, its handle names it in toasts. */
export type AgentKey = Pick<AgentSummary, "ref" | "handle">;

/** The lists, the agent, and an open Configuration page's status line (its "Changes apply at next start"). */
const refresh = (qc: QueryClient, ref: string) =>
  Promise.all([
    qc.invalidateQueries({ queryKey: ["agents"] }),
    // A parent's Sessions section (an ended or restored session moves between its groups).
    qc.invalidateQueries({ queryKey: ["sessions"] }),
    qc.invalidateQueries({ queryKey: ["agent", ref] }),
    qc.invalidateQueries({ queryKey: agentConfigQueryOptions(ref).queryKey, exact: true }),
  ]);

/** " Pending messages are sent with the next message." when the restored agent has some queued. */
async function pendingNote(qc: QueryClient, ref: string): Promise<string> {
  try {
    const d = await qc.fetchQuery(agentDetailQueryOptions(ref));
    return d.queue.some((q) => q.kind === "message")
      ? " Pending messages are sent with the next message."
      : "";
  } catch {
    return "";
  }
}

/** What an archive is, for its confirm and toast. */
export type ArchiveAs =
  /** An agent, which may have sessions: the parent confirm and "Archived @handle.". */
  | { kind: "agent" }
  /** A live session being ended: its own confirm and "Ended <name>" (its name, not the handle). */
  | { kind: "session"; name: string };
const AS_AGENT: ArchiveAs = { kind: "agent" };

const confirmData = z.object({ sessions: z.array(z.string()), working: z.array(z.string()) });

/**
 * Archives the agent and toasts "Archived @handle." with Undo. Today's behaviour has no confirmation;
 * `confirm`, when given, is asked first and a false answer cancels. A 409 `confirm_required` (the archive would
 * end live sessions or working spawned agents too) opens the lost-work confirm; its button re-posts with
 * `confirm: true`. `as` says which confirm and toast: an agent (the parent confirm, which names its sessions) by
 * default, or a live session being ended (its own confirm, "Ended <name>").
 */
export async function archiveAgent(
  agent: AgentKey & { displayName?: string },
  qc: QueryClient,
  {
    confirm,
    onChanged,
    as = AS_AGENT,
    onArchived,
  }: {
    confirm?: () => boolean | Promise<boolean>;
    /** After the archive and after its Undo: for a view holding its own copy of the agent. */
    onChanged?: () => void;
    as?: ArchiveAs;
    /** As the archive succeeds (the first post or the confirmed one), before the toast. */
    onArchived?: () => void;
  } = {},
): Promise<void> {
  const { ref, handle } = agent;
  if (confirm && !(await confirm())) return;
  const archive = (body?: { confirm: true }) =>
    once(`archive:${ref}`, async () => {
      await api.archiveAgent(ref, body);
      void refresh(qc, ref);
      onArchived?.();
      onChanged?.();
      notify({
        text: as.kind === "session" ? endedToast(as.name) : `Archived @${handle}.`,
        // A failure throws to the toaster, which toasts the server's message.
        undo: async () => {
          await api.unarchiveAgent(ref);
          await refresh(qc, ref);
          onChanged?.();
        },
      });
    });
  const asked = (err: unknown) =>
    err instanceof ApiError && err.code === "confirm_required"
      ? confirmData.safeParse(err.body)
      : undefined;
  // `fresh` (the ask follows an automatic retry): the lists came from the server a moment ago, so the dialog shows
  // them as they are instead of pruning them by a cache that may lag (which would close it and retry in a loop).
  const ask = (lists: z.infer<typeof confirmData>, fresh = false) =>
    showArchiveConfirm({
      ref,
      handle,
      name: as.kind === "session" ? as.name : (agent.displayName ?? handle),
      kind: as.kind === "session" ? "session" : "parent",
      ...lists,
      fresh,
      confirm: async () => {
        try {
          await archive({ confirm: true });
        } catch (err) {
          // Something started meanwhile: ask again with the new lists, not the server's agent-addressed sentence.
          const again = asked(err);
          if (!again?.success) throw err;
          ask(again.data);
        }
      },
      retry: () => run(true),
    });
  const run = async (retried = false): Promise<void> => {
    try {
      await archive();
    } catch (err) {
      const data = asked(err);
      if (data?.success) {
        ask(data.data, retried);
        return;
      }
      // The server's message, whatever the blocker: reports to move, or live spawned agents to
      // terminate (both `has_reports`), each with its own advice.
      notify({ text: `Couldn't archive @${handle}: ${reason(err)}` });
    }
  };
  await run();
}

/**
 * Restores an archived agent. From a menu it toasts "Restored @handle." or the failure; `inline` (a
 * Restore button still on screen) toasts nothing. Resolves to the failure text, or undefined when
 * the agent was restored; a call made while a restore is in flight gets that restore's result.
 */
export async function restoreAgent(
  agent: AgentKey,
  qc: QueryClient,
  {
    inline = false,
    onChanged,
    onParentArchived,
  }: {
    inline?: boolean;
    onChanged?: () => void;
    /** An inline Restore of a session whose parent was archived meanwhile (409 `parent_archived`): the view says it itself. */
    onParentArchived?: (parentRef: string) => void;
  } = {},
): Promise<string | undefined> {
  return once(`restore:${agent.ref}`, async () => {
    try {
      await api.unarchiveAgent(agent.ref);
    } catch (err) {
      if (inline && onParentArchived && err instanceof ApiError && err.code === "parent_archived") {
        const parentRef = err.body.parentRef;
        if (typeof parentRef === "string") onParentArchived(parentRef);
      }
      const text = `Couldn't restore @${agent.handle}: ${reason(err)}`;
      if (!inline) notify({ text });
      return text;
    }
    const note = inline ? "" : await pendingNote(qc, agent.ref);
    await refresh(qc, agent.ref);
    onChanged?.();
    if (!inline) notify({ text: `Restored @${agent.handle}.${note}` });
    return undefined;
  });
}

// Restart now (I7 §9.4). The latch is a module store, so every Restart button for one agent shares it
// and it outlives the menu or button that started it.
const latch = new Map<string, { responded: boolean; framed: boolean }>();
const latchListeners = new Set<() => void>();
function setLatch(ref: string, next: { responded: boolean; framed: boolean } | undefined) {
  if (next) latch.set(ref, next);
  else if (!latch.delete(ref)) return;
  for (const l of latchListeners) l();
}
const subscribeLatch = (l: () => void) => {
  latchListeners.add(l);
  return () => void latchListeners.delete(l);
};

/** Pending from the click until both the response and the next status frame for the agent are in, or an
 *  `error` event arrives, whichever comes first. */
export const useRestartPending = (ref: string): boolean =>
  useSyncExternalStore(
    subscribeLatch,
    () => latch.has(ref),
    () => false,
  );

/** Fed from the app's WebSocket handler (as the status frames are), never a per-button listener. */
export function onRestartFrame(m: ServerMessage): void {
  if (m.type !== "agent_status" && m.type !== "session_event") return;
  const l = latch.get(m.agent);
  if (!l) return;
  if (m.type === "session_event") {
    if (m.event.event.type === "error") setLatch(m.agent, undefined);
  } else if (l.responded) setLatch(m.agent, undefined);
  else l.framed = true;
}

const lostWorkData = z.object({ tasks: z.array(z.string()), crons: z.array(z.string()) });

/** Forgets every pending restart: a reconnected socket may have dropped the frame that would end one, and a
 *  failing test mustn't leak one into the next. */
export function resetRestartLatch(): void {
  latch.clear();
  for (const l of latchListeners) l();
}

/** The request is in: toast the outcome, end the latch unless a status frame is still due, refresh. */
function settleRestart(agent: AgentKey, qc: QueryClient, status: RestartStatus): void {
  notify({ text: restartOutcomeText(agent.handle, status) });
  const l = latch.get(agent.ref);
  // Only a restart that is starting is followed by a status frame.
  if (status !== "restarting" || l?.framed) setLatch(agent.ref, undefined);
  else if (l) l.responded = true;
  void refresh(qc, agent.ref);
}

/** The confirm's "Restart anyway": the same latch, dedupe and refresh as Restart now. A failure throws
 *  to the dialog, which shows it and stays open. */
function forceRestart(agent: AgentKey, qc: QueryClient): Promise<void> {
  return once(`restart:${agent.ref}`, async () => {
    setLatch(agent.ref, { responded: false, framed: false });
    try {
      settleRestart(agent, qc, await postRestart(agent.ref, { force: true }));
    } catch (err) {
      setLatch(agent.ref, undefined);
      throw err;
    }
  });
}

/**
 * Restarts the agent now (no force) and toasts the outcome. A 409 `lost_work` opens the confirm; any other
 * failure toasts. The result lands on the agent it was asked for, wherever the asking menu has gone.
 * Resolves whether the restart request succeeded.
 */
export function restartAgentNow(agent: AgentKey, qc: QueryClient): Promise<boolean> {
  return once(`restart:${agent.ref}`, async () => {
    setLatch(agent.ref, { responded: false, framed: false });
    try {
      settleRestart(agent, qc, await postRestart(agent.ref));
      return true;
    } catch (err) {
      setLatch(agent.ref, undefined);
      const data =
        err instanceof ApiError && err.code === "lost_work"
          ? lostWorkData.safeParse(err.body.data)
          : undefined;
      if (data?.success)
        showRestartConfirm({ ...agent, ...data.data, force: () => forceRestart(agent, qc) });
      else notify({ text: `Couldn't restart @${agent.handle}: ${reason(err)}` });
      return false;
    }
  });
}
