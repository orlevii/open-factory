import { afterAll, afterEach, beforeAll, beforeEach, expect, test, vi } from "vitest";
import { notices } from "./notices.ts";
import { ev } from "./testing/fake-driver.ts";
import { RuntimeHarness } from "./testing/runtime-harness.ts";

const h = new RuntimeHarness();
beforeAll(() => h.setup());
afterAll(() => h.close());
beforeEach(() => h.makeRuntime());
afterEach(() => vi.useRealTimers());

const work = (id: string) => ev.toolCall(id, { op: "shell", command: "ls" });

/** A first message and the session start; the turn is left open. */
async function begin(body = "go") {
  await h.send(body);
  h.driver.last.emit(ev.session("sess-1"), ev.turn());
  await h.rt.settled();
}
const reminders = async () =>
  h.t.sql<{ body: string }[]>`select body from messages
    where to_id = ${h.agentId} and kind = 'system' and notice = 'reminder' order by created_at`;
const owedText = async (untold: boolean) =>
  notices.reminderText({ untold, owed: [await h.store.principalMention("u1")] });
test("a loop that made a tool call and told no one gets one hint when it goes idle", async () => {
  await begin();
  h.driver.last.emit(work("t1"), ev.toolResult("t1"), ev.usage(), ev.end());
  await h.rt.settled();
  expect((await reminders()).map((r) => r.body)).toEqual([await owedText(true)]);
  const batches = h.driver.last.sent;
  const last = batches[batches.length - 1] ?? [];
  expect(last).toHaveLength(1);
  expect(last[0]?.kind).toBe("system");
  expect(last[0]?.body).toContain("you did work and told no one");
});

test("the hint's own loop gets no second hint", async () => {
  await begin();
  h.driver.last.emit(work("t1"), ev.usage(), ev.end());
  await h.rt.settled();
  h.driver.last.emit(ev.turn(), work("t2"), ev.usage(), ev.end());
  await h.rt.settled();
  expect(await reminders()).toHaveLength(1);
});

test("a loop that sent a message gets no hint", async () => {
  await begin();
  await h.reply();
  h.driver.last.emit(
    ev.toolCall("t1", { op: "mcp", server: "factory", tool: "send_message", arguments: {} }),
    ev.usage(),
    ev.end(),
  );
  await h.rt.settled();
  expect(await reminders()).toHaveLength(0);
});

test("an unanswered human message gets a hint naming them, even with no tool calls", async () => {
  await begin("anyone there?");
  h.driver.last.emit(ev.usage(), ev.end());
  await h.rt.settled();
  const [r] = await reminders();
  expect(r?.body).toBe(await owedText(false));
  expect(r?.body).toContain(await h.store.principalMention("u1"));
});

test("no hint when the last turn was stopped or errored", async () => {
  await begin();
  h.driver.last.emit(work("t1"), ev.usage(), ev.end({ terminalReason: "aborted_tools" }));
  await h.rt.settled();
  expect(await reminders()).toHaveLength(0);
  await h.makeRuntime();
  await begin();
  h.driver.last.emit(work("t1"), ev.usage(), ev.end({ isError: true }));
  await h.rt.settled();
  expect(await reminders()).toHaveLength(0);
});

test("status is never idle between a loop and its reminder loop", async () => {
  await begin();
  const statuses = () =>
    h.frames.flatMap((f) => (f.type === "agent_status" ? [f.status as string] : []));
  h.frames.length = 0;
  h.driver.last.emit(work("t1"), ev.usage(), ev.end());
  await h.rt.settled();
  expect(await reminders()).toHaveLength(1);
  expect(statuses()).not.toContain("idle");
  h.driver.last.emit(ev.turn(), ev.usage(), ev.end());
  await h.rt.settled();
  expect(statuses().filter((s) => s === "idle")).toHaveLength(1);
  expect(statuses().at(-1)).toBe("idle");
});

test("a loop that ends by hibernating sends no hint, and the next loop starts fresh", async () => {
  await begin();
  h.driver.last.emit(work("t1"));
  await h.rt.settled();
  await h.rt.stop();
  expect(await reminders()).toHaveLength(0);
  await h.send("again");
  h.driver.last.emit(ev.session("sess-1"), ev.turn());
  await h.rt.settled();
  await h.reply();
  h.driver.last.emit(ev.usage(), ev.end());
  await h.rt.settled();
  expect(await reminders()).toHaveLength(0);
});
