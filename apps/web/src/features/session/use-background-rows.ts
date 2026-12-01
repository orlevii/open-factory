import type { Background, BackgroundTask, TaskEnded } from "@open-factory/shared";
import { useCallback, useLayoutEffect, useRef, useState } from "react";
import { useTaskEnded } from "@/features/agents/status-frames";

type Ended = { outcome: TaskEnded["outcome"]; at: string };

export type BackgroundRow = { task: BackgroundTask; ended?: Ended; live: boolean };

const NO_ROWS: BackgroundRow[] = [];

/** Keeps the popover's own ordered list while it is open (spec §5.4). Seeded from `background.tasks`
 *  when it opens; new tasks are appended as live; a task that leaves stays, ended. */
export function useBackgroundRows(
  background: Background,
  agentRef: string,
  open: boolean,
): { rows: BackgroundRow[]; allEnded: boolean } {
  const tasks = background.tasks;
  const [rows, setRows] = useState<BackgroundRow[]>(NO_ROWS);
  const openRef = useRef(false);
  const seeded = useRef(false);
  // The task ids in the set now, and `ended` entries received, by task id.
  const present = useRef(new Set<string>());
  const held = useRef(new Map<string, Ended>());

  useLayoutEffect(() => {
    openRef.current = open;
    if (!open) {
      seeded.current = false;
      present.current = new Set();
      held.current = new Map();
      setRows((prev) => (prev.length === 0 ? prev : NO_ROWS));
      return;
    }
    present.current = new Set(tasks.map((t) => t.taskId));
    if (!seeded.current) {
      seeded.current = true;
      setRows(tasks.map((task) => ({ task, live: false })));
      return;
    }
    const now = new Date().toISOString();
    setRows((prev) => {
      const next = reconcile(prev, tasks, held.current, now);
      return sameRows(prev, next) ? prev : next;
    });
  }, [open, tasks]);

  const onEnded = useCallback((ended: TaskEnded[]) => {
    if (!openRef.current) return;
    for (const e of ended) {
      const entry: Ended = { outcome: e.outcome, at: e.at };
      held.current.set(e.taskId, entry);
      // Still in the set: held until it leaves. Already left: upgrade the row in place.
      if (!present.current.has(e.taskId))
        setRows((prev) =>
          prev.map((r) => (r.task.taskId === e.taskId ? { ...r, ended: entry } : r)),
        );
    }
  }, []);
  useTaskEnded(agentRef, onEnded);

  const shown = open ? rows : NO_ROWS;
  const allEnded = shown.length > 0 && shown.every((r) => r.ended !== undefined);
  return { rows: shown, allEnded };
}

/** The same rows, one for one: no state change, so a frame that changed nothing shown re-renders nothing. */
function sameRows(a: BackgroundRow[], b: BackgroundRow[]): boolean {
  return a.length === b.length && a.every((r, i) => r === b[i]);
}

/** The list after the set changed: rows keep their place; a row that left ends (its held entry, else
 *  Finished now); new tasks are appended oldest first. */
function reconcile(
  prev: BackgroundRow[],
  tasks: BackgroundTask[],
  held: Map<string, Ended>,
  now: string,
): BackgroundRow[] {
  const current = new Map(tasks.map((t) => [t.taskId, t]));
  const out: BackgroundRow[] = [];
  const known = new Set<string>();
  for (const r of prev) {
    const id = r.task.taskId;
    known.add(id);
    const task = current.get(id);
    if (task) {
      // It came back: the entry from its last run is stale, and must not end this one.
      if (r.ended) held.delete(id);
      // A frame hands over new task objects: an unchanged one keeps its row (and the row's memo).
      if (!r.ended && JSON.stringify(task) === JSON.stringify(r.task)) out.push(r);
      else out.push({ task, live: r.live });
    } else if (r.ended) out.push(r);
    else
      out.push({
        task: r.task,
        live: r.live,
        ended: held.get(id) ?? { outcome: "completed", at: now },
      });
  }
  const appended = tasks
    .filter((t) => !known.has(t.taskId))
    .sort((a, b) => (a.startedAt < b.startedAt ? -1 : a.startedAt > b.startedAt ? 1 : 0));
  for (const task of appended) out.push({ task, live: true });
  return out;
}
