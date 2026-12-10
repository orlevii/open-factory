import type { LiveEvent, LiveEventBody } from "@open-factory/harness";
import type {
  AgentStatusFrame,
  HarnessEvent,
  LiveFrame,
  ServerMessage,
} from "@open-factory/shared";
import { afterAll, beforeAll, beforeEach, expect, test, vi } from "vitest";
import { testRef } from "../test/principals.ts";
import type { AgentRuntime } from "./agent-runtime.ts";
import { ev, type FakeDriver } from "./testing/fake-driver.ts";
import { RuntimeHarness } from "./testing/runtime-harness.ts";

const h = new RuntimeHarness();
beforeAll(() => h.setup());
afterAll(() => h.close());

let driver: FakeDriver;
let rt: AgentRuntime;
beforeEach(async () => {
  await h.makeRuntime();
  ({ driver, rt } = h);
});

const at = (line: number, e: LiveEventBody): LiveEvent => ({ ...e, line }) as LiveEvent;
const textStart = (line: number, messageId: string, index: number) =>
  at(line, { type: "text_start", itemKey: `${messageId}:${index}` });
const textDelta = (line: number, messageId: string, index: number, text: string) =>
  at(line, { type: "text_delta", itemKey: `${messageId}:${index}`, text });
const keyed = (text: string, messageId: string, blockIndex: number): HarnessEvent => ({
  type: "assistant_text",
  text,
  itemKey: `${messageId}:${blockIndex}`,
});
const liveFrames = () => h.frames.filter((f): f is LiveFrame => f.type === "live");
const liveTexts = () => rt.liveSnapshot().texts?.map((t) => t.append);
/** Lets the live loop (microtasks) and the coalescing window run. */
const tick = (ms = 0) => new Promise((r) => setTimeout(r, ms));

/** A started process with an open turn, the human's message already answered. */
async function openTurn() {
  await h.send("hi");
  driver.last.emitAt(1, ev.session(), ev.turn());
  await rt.settled();
  await h.reply(); // answered, so no end-of-loop reminder follows the turn
}

test("live text from the process is published and held for a snapshot", async () => {
  await openTurn();
  driver.last.emitLive(textStart(2, "m1", 0), textDelta(3, "m1", 0, "Hello"));
  await tick();
  expect(liveFrames()).toEqual([
    {
      type: "live",
      agent: testRef(rt.agent.id),
      texts: [{ itemKey: "m1:0", offset: 0, append: "Hello" }],
    },
  ]);
  expect(rt.liveSnapshot()).toEqual({
    type: "live",
    agent: testRef(rt.agent.id),
    reset: true,
    texts: [{ itemKey: "m1:0", offset: 0, append: "Hello" }],
    toolInput: null,
    thinking: null,
    subagents: [],
  });
});

test("the persisted assistant_text retires its block before its session_event is published", async () => {
  await openTurn();
  driver.last.emitLive(textStart(2, "m1", 0), textDelta(3, "m1", 0, "Hello"));
  await tick();
  let seen: string[] | undefined;
  const off = h.bus.subscribe(rt.agent.id, (m: ServerMessage) => {
    if (m.type === "session_event" && m.event.event.type === "assistant_text") seen = liveTexts();
  });
  driver.last.emitAt(4, keyed("Hello", "m1", 0));
  await rt.settled();
  off();
  expect(seen).toEqual([]);
  // a lagging delta of the retired block never brings it back
  driver.last.emitLive(textDelta(3, "m1", 0, " late"));
  await tick();
  expect(liveTexts()).toEqual([]);
});

test("a message_stop runs after the rows already queued: the persisted text is published, no retire frame goes first", async () => {
  await openTurn();
  driver.last.emitLive(textStart(2, "m1", 0), textDelta(3, "m1", 0, "Hello"));
  await tick();
  h.frames.length = 0;
  driver.last.emitAt(4, keyed("Hello", "m1", 0));
  driver.last.emitLive(at(5, { type: "message_stop", itemKeyPrefix: "m1:" }));
  await rt.settled();
  await tick();
  expect(liveFrames().filter((f) => f.retire?.length)).toEqual([]);
  expect(h.frames.some((f) => f.type === "session_event")).toBe(true);
  expect(liveTexts()).toEqual([]);
});

test("turn_end clears blocks from before its line and publishes a reset after the turn_end row", async () => {
  await openTurn();
  driver.last.emitLive(
    textStart(2, "m1", 0), // interrupted right after text_start: no persisted row
    at(3, { type: "thinking_start", estimatedTokens: 40 }), // thinking_tokens only: no stop
    textStart(9, "m2", 0), // a self-started turn the live loop already began
    textDelta(10, "m2", 0, "next"),
  );
  await tick();
  h.frames.length = 0;
  driver.last.emitAt(5, ev.usage(), ev.end());
  await rt.settled();
  const order = h.frames
    .filter((f) => f.type === "live" || f.type === "session_event")
    .map((f) => (f.type === "live" ? "live" : f.event.event.type));
  expect(order).toEqual(["usage", "turn_end", "live"]);
  expect(liveFrames()[0]).toMatchObject({
    reset: true,
    texts: [{ itemKey: "m2:0", offset: 0, append: "next" }],
    thinking: null,
    retire: ["m1:0"],
  });
  expect(rt.liveSnapshot().thinking).toBeNull();
});

test("exited clears everything, subagents included", async () => {
  await openTurn();
  driver.last.emitLive(
    at(2, {
      type: "subagent_progress",
      callId: "toolu_a",
      description: "Look around",
      subagentType: "Explore",
      toolUses: 2,
      tokens: 900,
      durationMs: 1200,
    }),
    textStart(3, "m1", 0),
    textDelta(4, "m1", 0, "partial"),
  );
  await tick(80);
  expect(rt.liveSnapshot().subagents).toHaveLength(1);
  driver.last.exit(1);
  await rt.settled();
  expect(rt.liveSnapshot()).toMatchObject({ texts: [], subagents: [] });
  expect(liveFrames().at(-1)).toMatchObject({ reset: true, texts: [], subagents: [] });
});

test("a subagent's live line goes when its call's result arrives, unless the call is async", async () => {
  await openTurn();
  const progress = (callId: string) =>
    at(2, {
      type: "subagent_progress",
      callId,
      description: "d",
      subagentType: "Explore",
      toolUses: 1,
      tokens: 1,
      durationMs: 1,
    });
  driver.last.emitLive(progress("toolu_sync"), progress("toolu_async"));
  await tick(80);
  driver.last.emitAt(
    3,
    ev.toolResult("toolu_sync", "done"),
    {
      type: "tool_result",
      callId: "toolu_async",
      text: "Async agent launched",
      isError: false,
      detail: { op: "subagent", async: true },
    },
    ev.taskStarted("task1", { callId: "toolu_async", kind: "agent" }),
  );
  await rt.settled();
  expect(rt.liveSnapshot().subagents?.map((p) => p.callId)).toEqual(["toolu_async"]);
  driver.last.emitAt(4, ev.taskFinished("task1"));
  await rt.settled();
  expect(rt.liveSnapshot().subagents).toEqual([]);
});

test("a restarted process's live queue is drained", async () => {
  await openTurn();
  driver.last.emitAt(2, ev.usage(), ev.end());
  await rt.settled();
  await rt.requestRestart();
  await rt.settled();
  await h.send("again");
  await rt.settled();
  expect(driver.starts).toHaveLength(2);
  const second = driver.last;
  expect(second.opts.resumeSessionId).toBe("sess-1");
  second.emitAt(1, ev.session(), ev.turn());
  await rt.settled();
  for (let i = 0; i < 50; i++) second.emitLive(textDelta(2 + i, "m9", 0, "x"));
  await tick(80);
  expect(second.live.pending).toBe(0);
  expect(liveTexts()).toEqual(["x".repeat(50)]);
  // the first process's queue ended with it and was drained to the end
  expect(driver.starts[0]?.live.pending).toBe(0);
});

test("the turn_end reset is published right after the turn_end row, before any later await", async () => {
  await openTurn();
  driver.last.emitLive(textStart(2, "m1", 0), textDelta(3, "m1", 0, "orphan"));
  await tick();
  let resetRightAfter: boolean | undefined;
  const off = h.bus.subscribe(rt.agent.id, (m: ServerMessage) => {
    if (m.type !== "session_event" || m.event.event.type !== "turn_end") return;
    const before = liveFrames().length;
    queueMicrotask(() => {
      resetRightAfter = liveFrames().length === before + 1 && liveFrames().at(-1)?.reset === true;
    });
  });
  driver.last.emitAt(5, ev.usage(), ev.end());
  await rt.settled();
  off();
  expect(resetRightAfter).toBe(true);
});

test("background subagent progress re-publishes agent_status at most twice a second", async () => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
  try {
    await openTurn();
    driver.last.emitAt(
      2,
      ev.toolCall("toolu_a", { op: "subagent", subagentType: "Explore" }, "Agent"),
      ev.taskStarted("task_a", {
        callId: "toolu_a",
        kind: "agent",
        subagentType: "Explore",
      }),
    );
    driver.last.emitAt(3, ev.usage(), ev.end());
    await rt.settled();
    const statusFrames = () =>
      h.frames.filter((f): f is AgentStatusFrame => f.type === "agent_status");
    h.frames.length = 0;
    for (let i = 1; i <= 10; i++) {
      driver.last.emitLive(
        at(3 + i, {
          type: "subagent_progress",
          callId: "toolu_a",
          description: "look",
          subagentType: "Explore",
          toolUses: i,
          tokens: 100 * i,
          durationMs: 1000,
        }),
      );
      await vi.advanceTimersByTimeAsync(100);
    }
    await vi.advanceTimersByTimeAsync(500);
    const progressFrames = statusFrames();
    expect(progressFrames.length).toBeGreaterThanOrEqual(1);
    expect(progressFrames.length).toBeLessThanOrEqual(2);
    expect(progressFrames.at(-1)?.background?.tasks[0]?.progress).toMatchObject({ toolUses: 10 });

    h.frames.length = 0;
    driver.last.emitLive(
      at(20, {
        type: "subagent_progress",
        callId: "toolu_a",
        description: "look",
        subagentType: "Explore",
        toolUses: 10,
        tokens: 1000,
        durationMs: 1000,
      }),
    );
    await vi.advanceTimersByTimeAsync(1_000);
    expect(statusFrames()).toHaveLength(0);
  } finally {
    vi.useRealTimers();
  }
});

test("a finished background task's outcome rides once on the next agent_status", async () => {
  await openTurn();
  driver.last.emitAt(2, ev.background([{ taskId: "t" }]));
  await rt.settled();
  h.frames.length = 0;
  driver.last.emitAt(3, ev.taskFinished("t", "failed"));
  await rt.settled();
  const withEnded = h.frames.filter(
    (f): f is AgentStatusFrame => f.type === "agent_status" && f.ended !== undefined,
  );
  expect(withEnded).toHaveLength(1);
  expect(withEnded[0]?.ended).toEqual([{ taskId: "t", outcome: "failed", at: expect.any(String) }]);
  h.frames.length = 0;
  driver.last.emitAt(4, ev.background([{ taskId: "u" }]));
  await rt.settled();
  const next = h.frames.filter((f): f is AgentStatusFrame => f.type === "agent_status");
  expect(next.at(-1)?.ended).toBeUndefined();
  expect(next.at(-1)?.background?.tasks.map((t) => t.taskId)).toEqual(["u"]);
});
