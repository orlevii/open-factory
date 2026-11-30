import type { Background, BackgroundTask, TaskEnded } from "@open-factory/shared";
import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { applyStatusFrames } from "@/features/agents/status-frames";
import { createQueryClient } from "@/lib/query-client";
import { refFor } from "@/test/refs";
import { useBackgroundRows } from "./use-background-rows";

const REF = refFor("dev");
const T0 = Date.parse("2026-11-30T10:00:00.000Z");
const at = (ms: number) => new Date(T0 + ms).toISOString();

const task = (taskId: string, startedMs = 0): BackgroundTask => ({
  taskId,
  kind: "shell",
  description: taskId,
  startedAt: at(startedMs),
});
const bg = (...tasks: BackgroundTask[]): Background => ({ tasks, crons: 0 });

/** Sends an agent_status frame carrying `ended` through the real frame loop. */
const sendEnded = (ended: TaskEnded[]) =>
  act(() =>
    applyStatusFrames(createQueryClient(), [
      {
        type: "agent_status",
        agent: REF,
        status: "working",
        turnOpen: true,
        restartPending: false,
        restartWaitingOn: 0,
        restartChanges: [],
        ended,
      },
    ]),
  );

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(T0);
});
afterEach(() => {
  vi.useRealTimers();
});

const mount = (initial: { bg: Background; open: boolean }) =>
  renderHook(
    ({ bg, open }: { bg: Background; open: boolean }) => useBackgroundRows(bg, REF, open),
    {
      initialProps: initial,
    },
  );

test("seeded rows aren't live; appended rows are, at the end, oldest first", () => {
  const { result, rerender } = mount({ bg: bg(task("t1", 0)), open: true });
  expect(result.current.rows).toEqual([{ task: task("t1", 0), live: false }]);

  rerender({ bg: bg(task("t1", 0), task("t3", 2000), task("t2", 1000)), open: true });
  expect(result.current.rows.map((r) => [r.task.taskId, r.live])).toEqual([
    ["t1", false],
    ["t2", true],
    ["t3", true],
  ]);
});

test("a task that leaves the set stays as Finished at the time it left", () => {
  const { result, rerender } = mount({ bg: bg(task("t1")), open: true });
  vi.setSystemTime(T0 + 5000);
  rerender({ bg: bg(), open: true });
  expect(result.current.rows).toEqual([
    { task: task("t1"), live: false, ended: { outcome: "completed", at: at(5000) } },
  ]);
  expect(result.current.allEnded).toBe(true);
});

test("ended before leaving: the row reads Failed once it leaves", () => {
  const { result, rerender } = mount({ bg: bg(task("t1")), open: true });
  sendEnded([{ taskId: "t1", outcome: "failed", at: at(4000) }]);
  // Still in the set: the entry is held, not shown.
  expect(result.current.rows[0]?.ended).toBeUndefined();
  vi.setSystemTime(T0 + 5000);
  rerender({ bg: bg(), open: true });
  expect(result.current.rows[0]?.ended).toEqual({ outcome: "failed", at: at(4000) });
});

test("ended after leaving: the row upgrades from Finished to Stopped", () => {
  const { result, rerender } = mount({ bg: bg(task("t1")), open: true });
  vi.setSystemTime(T0 + 5000);
  rerender({ bg: bg(), open: true });
  expect(result.current.rows[0]?.ended).toEqual({ outcome: "completed", at: at(5000) });
  sendEnded([{ taskId: "t1", outcome: "stopped", at: at(6000) }]);
  expect(result.current.rows).toHaveLength(1);
  expect(result.current.rows[0]?.ended).toEqual({ outcome: "stopped", at: at(6000) });
});

test("closing and reopening drops ended rows", () => {
  const { result, rerender } = mount({ bg: bg(task("t1")), open: true });
  rerender({ bg: bg(), open: true });
  expect(result.current.rows).toHaveLength(1);
  rerender({ bg: bg(), open: false });
  expect(result.current.rows).toEqual([]);
  rerender({ bg: bg(task("t2")), open: true });
  expect(result.current.rows).toEqual([{ task: task("t2"), live: false }]);
  expect(result.current.allEnded).toBe(false);
});

test("allEnded when every row has ended", () => {
  const { result, rerender } = mount({ bg: bg(task("t1"), task("t2")), open: true });
  expect(result.current.allEnded).toBe(false);
  rerender({ bg: bg(task("t1")), open: true });
  expect(result.current.allEnded).toBe(false);
  rerender({ bg: bg(), open: true });
  expect(result.current.allEnded).toBe(true);
});

test("a task that comes back drops its stale ended entry: leaving again is Finished, not Failed", () => {
  const { result, rerender } = mount({ bg: bg(task("t1")), open: true });
  sendEnded([{ taskId: "t1", outcome: "failed", at: at(4000) }]);
  vi.setSystemTime(T0 + 5000);
  rerender({ bg: bg(), open: true });
  expect(result.current.rows[0]?.ended?.outcome).toBe("failed");
  rerender({ bg: bg(task("t1")), open: true });
  expect(result.current.rows[0]?.ended).toBeUndefined();
  vi.setSystemTime(T0 + 9000);
  rerender({ bg: bg(), open: true });
  expect(result.current.rows[0]?.ended).toEqual({ outcome: "completed", at: at(9000) });
});

test("a frame that changed nothing keeps the very same rows (and each row's identity)", () => {
  const { result, rerender } = mount({ bg: bg(task("t1"), task("t2")), open: true });
  const before = result.current.rows;
  // New task objects, deep-equal: no state change.
  rerender({ bg: bg(task("t1"), task("t2")), open: true });
  expect(result.current.rows).toBe(before);
  // One task changed: only its row is a new object.
  rerender({ bg: bg(task("t1"), { ...task("t2"), description: "renamed" }), open: true });
  expect(result.current.rows).not.toBe(before);
  expect(result.current.rows[0]).toBe(before[0]);
  expect(result.current.rows[1]?.task.description).toBe("renamed");
});
