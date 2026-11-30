import { expect, test } from "vitest";
import { BackgroundTasks } from "./background-tasks.ts";

const T = Date.parse("2026-11-30T10:00:00.000Z");
const T2 = T + 90_000;
const iso = (ms: number) => new Date(ms).toISOString();
const none = () => undefined;

test("a Monitor call then its started event make a monitor with its command, seq and end", () => {
  const bt = new BackgroundTasks();
  bt.toolCall(
    { toolUseId: "u1", name: "Monitor", input: { command: "tail -f x", timeout_ms: 60000 } },
    42,
  );
  bt.started(
    {
      type: "background_task_started",
      taskId: "t1",
      toolUseId: "u1",
      taskType: "local_bash",
      description: "watch",
    },
    T,
  );
  bt.set([{ taskId: "t1", taskType: "local_bash" }], T);
  expect(bt.view(none, true)).toEqual([
    {
      taskId: "t1",
      kind: "monitor",
      description: "watch",
      startedAt: iso(T),
      toolUseId: "u1",
      eventSeq: 42,
      command: "tail -f x",
      endsBy: iso(T + 60000),
    },
  ]);
});

test("a set before the started event shows a shell, then upgrades to a monitor", () => {
  const bt = new BackgroundTasks();
  bt.set([{ taskId: "t1", taskType: "local_bash", description: "watch" }], T);
  expect(bt.view(none, true)).toEqual([
    { taskId: "t1", kind: "shell", description: "watch", startedAt: iso(T) },
  ]);
  bt.toolCall({ toolUseId: "u1", name: "Monitor", input: { command: "tail -f x" } }, 7);
  bt.started(
    { type: "background_task_started", taskId: "t1", toolUseId: "u1", taskType: "local_bash" },
    T2,
  );
  const [task] = bt.view(none, true);
  expect(task?.kind).toBe("monitor");
  expect(task?.startedAt).toBe(iso(T));
  expect(task?.command).toBe("tail -f x");
});

test("a started event with no known tool call classifies by task type", () => {
  const bt = new BackgroundTasks();
  bt.started(
    {
      type: "background_task_started",
      taskId: "t1",
      toolUseId: "zz",
      taskType: "local_bash",
      description: "build",
    },
    T,
  );
  bt.set([{ taskId: "t1", taskType: "local_bash" }], T);
  const [task] = bt.view(none, true);
  expect(task).toEqual({
    taskId: "t1",
    kind: "shell",
    description: "build",
    startedAt: iso(T),
    toolUseId: "zz",
  });
  expect(task).not.toHaveProperty("command");
  expect(task).not.toHaveProperty("eventSeq");
});

test("a ws monitor stores the redacted URL and the redacted flag", () => {
  const bt = new BackgroundTasks();
  bt.toolCall(
    {
      toolUseId: "u1",
      name: "Monitor",
      input: { ws: { url: "wss://user:pw@example.com/feed?token=abc" }, persistent: true },
    },
    3,
  );
  bt.started(
    { type: "background_task_started", taskId: "t1", toolUseId: "u1", taskType: "monitor_ws" },
    T,
  );
  bt.set([{ taskId: "t1", taskType: "monitor_ws" }], T);
  const [task] = bt.view(none, true);
  expect(task).toEqual({
    taskId: "t1",
    kind: "monitor",
    description: "",
    startedAt: iso(T),
    toolUseId: "u1",
    eventSeq: 3,
    command: "wss://example.com/feed",
    commandRedacted: true,
    persistent: true,
  });
});

const amb = { taskId: "amb", taskType: "monitor_mcp", ambient: true } as const;
const aw = { taskId: "aw", taskType: "local_agent", awaited: true, description: "await" } as const;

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
  bt.toolCall({ toolUseId: "u1", name: "Monitor", input: { command: "tail -f x" } }, 1);
  bt.started(
    { type: "background_task_started", taskId: "t1", toolUseId: "u1", taskType: "local_bash" },
    T,
  );
  expect(bt.otherTasks(true)).toBe(true);
  expect(bt.agentTasks(true)).toBe(false);
});

test("started keeps the earlier start time and a persistent monitor has no end", () => {
  const bt = new BackgroundTasks();
  bt.set([{ taskId: "t1", taskType: "local_bash" }], T);
  bt.toolCall({ toolUseId: "u1", name: "Monitor", input: { command: "x", persistent: true } }, 1);
  bt.started(
    { type: "background_task_started", taskId: "t1", toolUseId: "u1", taskType: "local_bash" },
    T2,
  );
  const [task] = bt.view(none, true);
  expect(task?.startedAt).toBe(iso(T));
  expect(task?.persistent).toBe(true);
  expect(task).not.toHaveProperty("endsBy");
});

test("a set fills the description of a started task that had none", () => {
  const bt = new BackgroundTasks();
  bt.started(
    { type: "background_task_started", taskId: "t1", taskType: "local_bash" },
    T,
  );
  bt.set([{ taskId: "t1", taskType: "local_bash", description: "build" }], T2);
  expect(bt.view(none, true)).toEqual([
    { taskId: "t1", kind: "shell", description: "build", startedAt: iso(T) },
  ]);
});

test("a started event with an earlier time than the set lowers startedAt", () => {
  const bt = new BackgroundTasks();
  bt.set([{ taskId: "t1", taskType: "local_bash" }], T2);
  bt.started(
    { type: "background_task_started", taskId: "t1", toolUseId: "u1", taskType: "local_bash" },
    T,
  );
  expect(bt.view(none, true)[0]?.startedAt).toBe(iso(T));
});

test("finished still ends a task that set dropped, once", () => {
  const bt = new BackgroundTasks();
  bt.started(
    { type: "background_task_started", taskId: "t1", toolUseId: "u1", taskType: "local_bash" },
    T,
  );
  bt.set([], T2);
  expect(bt.size).toBe(0);
  expect(bt.finished({ taskId: "t1", status: "completed" }, T2)).toBe("u1");
  expect(bt.takeEnded()).toEqual([{ taskId: "t1", outcome: "completed", at: iso(T2) }]);
  expect(bt.finished({ taskId: "t1", status: "completed" }, T2)).toBeUndefined();
  expect(bt.takeEnded()).toEqual([]);
});

test("finished for a never-seen task queues nothing", () => {
  const bt = new BackgroundTasks();
  expect(bt.finished({ taskId: "nope", status: "completed" }, T)).toBeUndefined();
  expect(bt.takeEnded()).toEqual([]);
});

test("finished queues the outcome once", () => {
  const bt = new BackgroundTasks();
  bt.toolCall({ toolUseId: "u1", name: "Bash", input: { command: "sleep 9" } }, 1);
  bt.started(
    { type: "background_task_started", taskId: "t1", toolUseId: "u1", taskType: "local_bash" },
    T,
  );
  expect(bt.finished({ taskId: "t1", status: "killed" }, T2)).toBe("u1");
  expect(bt.takeEnded()).toEqual([{ taskId: "t1", outcome: "stopped", at: iso(T2) }]);
  expect(bt.takeEnded()).toEqual([]);
  expect(bt.view(none, true)).toEqual([]);
});

test("an agent task carries its progress from the lookup", () => {
  const bt = new BackgroundTasks();
  bt.toolCall({ toolUseId: "u1", name: "Agent", input: { subagent_type: "Explore" } }, 5);
  bt.started(
    {
      type: "background_task_started",
      taskId: "t1",
      toolUseId: "u1",
      taskType: "local_agent",
      description: "scan",
    },
    T,
  );
  bt.set([{ taskId: "t1", taskType: "local_agent" }], T);
  const progress = {
    toolUseId: "u1",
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
      toolUseId: "u1",
      eventSeq: 5,
      subagentType: "Explore",
      progress: { toolUses: 4, tokens: 900, lastTool: "Grep" },
    },
  ]);
  expect(bt.isAgentToolUse("u1")).toBe(true);
  expect(bt.agentTasks(true)).toBe(true);
});

test("endTurn drops unclaimed tool calls", () => {
  const bt = new BackgroundTasks();
  bt.toolCall({ toolUseId: "u1", name: "Bash", input: { command: "ls" } }, 1);
  bt.endTurn();
  bt.started(
    { type: "background_task_started", taskId: "t1", toolUseId: "u1", taskType: "local_bash" },
    T,
  );
  bt.set([{ taskId: "t1", taskType: "local_bash" }], T);
  expect(bt.view(none, true)).toEqual([
    { taskId: "t1", kind: "shell", startedAt: iso(T), toolUseId: "u1", description: "" },
  ]);
});

test("the tool call map keeps at most 200 entries, dropping the oldest", () => {
  const bt = new BackgroundTasks();
  for (let i = 0; i < 201; i += 1) {
    bt.toolCall({ toolUseId: `u${i}`, name: "Bash", input: { command: `cmd ${i}` } }, i);
  }
  bt.started(
    { type: "background_task_started", taskId: "old", toolUseId: "u0", taskType: "local_bash" },
    T,
  );
  bt.started(
    { type: "background_task_started", taskId: "new", toolUseId: "u200", taskType: "local_bash" },
    T,
  );
  bt.set(
    [
      { taskId: "old", taskType: "local_bash" },
      { taskId: "new", taskType: "local_bash" },
    ],
    T,
  );
  const byId = Object.fromEntries(bt.view(none, true).map((t) => [t.taskId, t]));
  expect(byId.old).not.toHaveProperty("command");
  expect(byId.new?.command).toBe("cmd 200");
});

test("clear forgets tasks, tool calls and the queue", () => {
  const bt = new BackgroundTasks();
  bt.toolCall({ toolUseId: "u9", name: "Bash", input: { command: "ls" } }, 1);
  bt.set([{ taskId: "t1", taskType: "local_bash" }, amb], T);
  bt.set([{ taskId: "t1", taskType: "local_bash" }, amb], T);
  bt.started(
    { type: "background_task_started", taskId: "t2", toolUseId: "u2", taskType: "local_bash" },
    T,
  );
  bt.finished({ taskId: "t2", status: "completed" }, T2);
  bt.clear();
  expect(bt.size).toBe(0);
  expect(bt.view(none, false)).toEqual([]);
  expect(bt.takeEnded()).toEqual([]);
  expect(bt.ambientLive()).toBe(false);
  expect(bt.isAgentToolUse("u9")).toBe(false);
  bt.started(
    { type: "background_task_started", taskId: "t3", toolUseId: "u9", taskType: "local_bash" },
    T,
  );
  expect(bt.view(none, true)[0]).not.toHaveProperty("command");
});
