import type { AnyEvent } from "@open-factory/shared";
import { expect, test } from "vitest";
import { BackgroundTasks } from "./background-tasks.ts";

const T = Date.parse("2026-11-30T10:00:00.000Z");
const T2 = T + 90_000;
const iso = (ms: number) => new Date(ms).toISOString();
const none = () => undefined;

type Started = Extract<AnyEvent, { type: "background_task_started" }>;
const started = (e: Partial<Started> & { taskId: string }): Started => ({
  type: "background_task_started",
  kind: "shell",
  ...e,
});
const shellCall = (callId: string) => ({ callId, args: { op: "shell" as const, command: "x" } });
const otherCall = (callId: string) => ({ callId, args: { op: "other" as const } });
const agentCall = (callId: string) => ({ callId, args: { op: "subagent" as const } });

test("a monitor's event gives its command, end and the call's seq", () => {
  const bt = new BackgroundTasks();
  bt.toolCall(shellCall("u1"), 42);
  bt.started(
    started({
      taskId: "t1",
      callId: "u1",
      kind: "monitor",
      description: "watch",
      command: "tail -f x",
      monitor: { timeoutMs: 60000 },
    }),
    T,
  );
  bt.set([{ taskId: "t1", kind: "shell" }], T);
  expect(bt.view(none, true)).toEqual([
    {
      taskId: "t1",
      kind: "monitor",
      description: "watch",
      startedAt: iso(T),
      callId: "u1",
      eventSeq: 42,
      command: "tail -f x",
      endsBy: iso(T + 60000),
    },
  ]);
});

test("a task's kind comes from its event, not its tool's name", () => {
  const bt = new BackgroundTasks();
  bt.toolCall(otherCall("c"), 7);
  bt.started(
    started({
      kind: "monitor",
      taskId: "t",
      callId: "c",
      command: "wss://host/feed",
      commandRedacted: true,
    }),
    T,
  );
  const [task] = bt.view(none, true);
  expect(task).toMatchObject({
    kind: "monitor",
    eventSeq: 7,
    command: "wss://host/feed",
    commandRedacted: true,
  });
});

test("a set before the started event shows a shell, then upgrades to a monitor", () => {
  const bt = new BackgroundTasks();
  bt.set([{ taskId: "t1", kind: "shell", description: "watch" }], T);
  expect(bt.view(none, true)).toEqual([
    { taskId: "t1", kind: "shell", description: "watch", startedAt: iso(T) },
  ]);
  bt.toolCall(shellCall("u1"), 7);
  bt.started(started({ taskId: "t1", callId: "u1", kind: "monitor", command: "tail -f x" }), T2);
  const [task] = bt.view(none, true);
  expect(task?.kind).toBe("monitor");
  expect(task?.startedAt).toBe(iso(T));
  expect(task?.command).toBe("tail -f x");
});

test("a started event with no known tool call has no seq", () => {
  const bt = new BackgroundTasks();
  bt.started(started({ taskId: "t1", callId: "zz", description: "build" }), T);
  bt.set([{ taskId: "t1", kind: "shell" }], T);
  const [task] = bt.view(none, true);
  expect(task).toEqual({
    taskId: "t1",
    kind: "shell",
    description: "build",
    startedAt: iso(T),
    callId: "zz",
  });
  expect(task).not.toHaveProperty("command");
  expect(task).not.toHaveProperty("eventSeq");
});

const amb = { taskId: "amb", kind: "monitor", ambient: true } as const;
const aw = { taskId: "aw", kind: "agent", awaited: true, description: "await" } as const;

test("an ambient task is left out of the view and the status inputs", () => {
  const bt = new BackgroundTasks();
  bt.set([amb], T);
  for (const open of [true, false]) {
    expect(bt.view(none, open)).toEqual([]);
    expect(bt.agentTasks(open)).toBe(false);
    expect(bt.otherTasks(open)).toBe(false);
  }
});

test("an ambient task is counted by ambientLive and size but not nonAmbient", () => {
  const bt = new BackgroundTasks();
  bt.set([amb], T);
  expect(bt.ambientLive()).toBe(true);
  expect(bt.nonAmbient()).toBe(0);
  expect(bt.size).toBe(1);
});

test("an awaited task is left out only while the turn is open", () => {
  const bt = new BackgroundTasks();
  bt.set([aw], T);
  expect(bt.view(none, true)).toEqual([]);
  expect(bt.agentTasks(true)).toBe(false);
  expect(bt.view(none, false).map((t) => t.taskId)).toEqual(["aw"]);
  expect(bt.agentTasks(false)).toBe(true);
  expect(bt.otherTasks(false)).toBe(false);
});

test("nonAmbient counts awaited tasks and not ambient ones", () => {
  const bt = new BackgroundTasks();
  bt.set([amb, aw], T);
  expect(bt.nonAmbient()).toBe(1);
  expect(bt.size).toBe(2);
});

test("a monitor task counts as other, not agent", () => {
  const bt = new BackgroundTasks();
  bt.started(started({ taskId: "t1", callId: "u1", kind: "monitor" }), T);
  expect(bt.otherTasks(true)).toBe(true);
  expect(bt.agentTasks(true)).toBe(false);
});

test("started keeps the earlier start time and a persistent monitor has no end", () => {
  const bt = new BackgroundTasks();
  bt.set([{ taskId: "t1", kind: "shell" }], T);
  bt.started(
    started({ taskId: "t1", kind: "monitor", monitor: { persistent: true }, command: "x" }),
    T2,
  );
  const [task] = bt.view(none, true);
  expect(task?.startedAt).toBe(iso(T));
  expect(task?.persistent).toBe(true);
  expect(task).not.toHaveProperty("endsBy");
});

test("a set fills the description of a started task that had none", () => {
  const bt = new BackgroundTasks();
  bt.started(started({ taskId: "t1" }), T);
  bt.set([{ taskId: "t1", kind: "shell", description: "build" }], T2);
  expect(bt.view(none, true)).toEqual([
    { taskId: "t1", kind: "shell", description: "build", startedAt: iso(T) },
  ]);
});

test("a started event with an earlier time than the set lowers startedAt", () => {
  const bt = new BackgroundTasks();
  bt.set([{ taskId: "t1", kind: "shell" }], T2);
  bt.started(started({ taskId: "t1", callId: "u1" }), T);
  expect(bt.view(none, true)[0]?.startedAt).toBe(iso(T));
});

test("finished still ends a task that set dropped, once", () => {
  const bt = new BackgroundTasks();
  bt.started(started({ taskId: "t1", callId: "u1" }), T);
  bt.set([], T2);
  expect(bt.size).toBe(0);
  expect(bt.finished({ taskId: "t1", outcome: "completed" }, T2)).toBe("u1");
  expect(bt.takeEnded()).toEqual([{ taskId: "t1", outcome: "completed", at: iso(T2) }]);
  expect(bt.finished({ taskId: "t1", outcome: "completed" }, T2)).toBeUndefined();
  expect(bt.takeEnded()).toEqual([]);
});

test("finished for a never-seen task queues nothing", () => {
  const bt = new BackgroundTasks();
  expect(bt.finished({ taskId: "nope", outcome: "completed" }, T)).toBeUndefined();
  expect(bt.takeEnded()).toEqual([]);
});

test("finished queues the outcome once", () => {
  const bt = new BackgroundTasks();
  bt.toolCall(shellCall("u1"), 1);
  bt.started(started({ taskId: "t1", callId: "u1" }), T);
  expect(bt.finished({ taskId: "t1", outcome: "stopped" }, T2)).toBe("u1");
  expect(bt.takeEnded()).toEqual([{ taskId: "t1", outcome: "stopped", at: iso(T2) }]);
  expect(bt.takeEnded()).toEqual([]);
  expect(bt.view(none, true)).toEqual([]);
});

test("an agent task carries its progress from the lookup", () => {
  const bt = new BackgroundTasks();
  bt.toolCall(agentCall("u1"), 5);
  expect(bt.isAgentCall("u1")).toBe(true);
  bt.started(
    started({
      taskId: "t1",
      callId: "u1",
      kind: "agent",
      description: "scan",
      subagentType: "Explore",
    }),
    T,
  );
  bt.set([{ taskId: "t1", kind: "agent" }], T);
  const progress = {
    callId: "u1",
    description: "scan",
    subagentType: "Explore",
    toolUses: 4,
    tokens: 900,
    durationMs: 1000,
    lastTool: "Grep",
  };
  const lookup = (id: string) => (id === "u1" ? progress : undefined);
  expect(bt.view(lookup, true)).toEqual([
    {
      taskId: "t1",
      kind: "agent",
      description: "scan",
      startedAt: iso(T),
      callId: "u1",
      eventSeq: 5,
      subagentType: "Explore",
      progress: { toolUses: 4, tokens: 900, lastTool: "Grep" },
    },
  ]);
  bt.endTurn();
  expect(bt.isAgentCall("u1")).toBe(true); // the live agent task still names it
  expect(bt.agentTasks(true)).toBe(true);
});

test("a shell call is not an agent call", () => {
  const bt = new BackgroundTasks();
  bt.toolCall(shellCall("u1"), 1);
  expect(bt.isAgentCall("u1")).toBe(false);
});

test("endTurn drops unclaimed tool calls", () => {
  const bt = new BackgroundTasks();
  bt.toolCall(shellCall("u1"), 1);
  bt.endTurn();
  bt.started(started({ taskId: "t1", callId: "u1" }), T);
  bt.set([{ taskId: "t1", kind: "shell" }], T);
  expect(bt.view(none, true)).toEqual([
    { taskId: "t1", kind: "shell", startedAt: iso(T), callId: "u1", description: "" },
  ]);
});

test("the tool call map keeps at most 200 entries, dropping the oldest", () => {
  const bt = new BackgroundTasks();
  for (let i = 0; i < 201; i += 1) bt.toolCall(shellCall(`u${i}`), i);
  bt.started(started({ taskId: "old", callId: "u0" }), T);
  bt.started(started({ taskId: "new", callId: "u200" }), T);
  bt.set(
    [
      { taskId: "old", kind: "shell" },
      { taskId: "new", kind: "shell" },
    ],
    T,
  );
  const byId = Object.fromEntries(bt.view(none, true).map((t) => [t.taskId, t]));
  expect(byId.old).not.toHaveProperty("eventSeq");
  expect(byId.new?.eventSeq).toBe(200);
});

test("clear forgets tasks, tool calls and the queue", () => {
  const bt = new BackgroundTasks();
  bt.toolCall(agentCall("u9"), 1);
  bt.set([{ taskId: "t1", kind: "shell" }, amb], T);
  bt.started(started({ taskId: "t2", callId: "u2" }), T);
  bt.finished({ taskId: "t2", outcome: "completed" }, T2);
  bt.clear();
  expect(bt.size).toBe(0);
  expect(bt.view(none, false)).toEqual([]);
  expect(bt.takeEnded()).toEqual([]);
  expect(bt.ambientLive()).toBe(false);
  expect(bt.isAgentCall("u9")).toBe(false);
  bt.started(started({ taskId: "t3", callId: "u9" }), T);
  expect(bt.view(none, true)[0]).not.toHaveProperty("eventSeq");
});

test("calls that cannot start a task are not remembered, so many of them never evict a subagent's call", () => {
  const bt = new BackgroundTasks();
  bt.toolCall(agentCall("agent1"), 1);
  for (let i = 0; i < 500; i++)
    bt.toolCall({ callId: `r${i}`, args: { op: "read" as const, path: "/a" } }, 2 + i);
  expect(bt.isAgentCall("agent1")).toBe(true);
  expect(bt.isAgentCall("r0")).toBe(false);
});
