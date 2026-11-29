// Spec §8.3 and the PR 1 done-when: a config-change restart never interrupts a turn or background work, and the agent
// resumes its session. Ambient tasks (monitors) don't keep the agent busy; a crash mid-turn recovers on the same session.
import { type ConfigSnapshot, describeChanges } from "@open-factory/shared";
import { afterAll, beforeAll, beforeEach, expect, test } from "vitest";
import { notices } from "./notices.ts";
import { ev, type FakeProcess } from "./testing/fake-driver.ts";
import { RuntimeHarness } from "./testing/runtime-harness.ts";

const h = new RuntimeHarness();
beforeAll(() => h.setup());
afterAll(() => h.close());
beforeEach(async () => {
  await h.makeRuntime();
});

const events = async () => (await h.store.after(h.agentId, 0, 1000)).map((e) => e.event);
const batches = (p: FakeProcess | undefined) => (p?.sent ?? []).map((b) => b.map((m) => m.body));

/** The config on disk after the save: the agent's model set to opus (the fake started with none). */
const saved: ConfigSnapshot = {
  doc: { yaml: { model: "opus" }, settings: {}, mcp: { mcpServers: {} } },
  library: { skills: {} },
  persona: null,
};

/** A saved config change, as `ConfigChanges.apply` hands it to a running agent: the notice, then the restart check. */
async function saveChange(): Promise<string[]> {
  const started = h.rt.started;
  if (!started) throw new Error("not started");
  const changes = describeChanges(started, saved);
  expect(changes).not.toEqual([]);
  await h.rt.recordConfigNotice(changes);
  await h.rt.requestRestart({ current: async () => saved });
  await h.rt.settled();
  return changes;
}

/** A started, idle process on session sess-1. */
async function idle() {
  await h.send("hi");
  h.driver.last.emit(...ev.fullTurn("sess-1"));
  await h.rt.settled();
}

/** The next message starts a new process: it resumes sess-1 and its first input leads with the change notice. */
async function expectResumedWithNotice(changes: string[]) {
  await h.send("next");
  expect(h.driver.starts).toHaveLength(2);
  expect(h.driver.last.opts.resumeSessionId).toBe("sess-1");
  expect(batches(h.driver.last)[0]).toEqual([notices.configChanged(changes), "next"]);
}

test("config change mid-turn waits for turn_end, then hibernates for apply_changes and resumes with the notice", async () => {
  await idle();
  await h.send("work");
  h.driver.last.emit(ev.turn()); // the turn holds
  await h.rt.settled();
  const changes = await saveChange();
  expect(h.driver.last.stopped).toBe(false);
  expect(h.rt.live().restartPending).toBe(true);
  expect((await events()).map((e) => e.type)).not.toContain("hibernated");

  h.driver.last.emit(ev.usage(), ev.end());
  await h.rt.settled();
  expect(h.driver.starts[0]?.stopped).toBe(true);
  expect((await events()).at(-1)).toMatchObject({ type: "hibernated", reason: "apply_changes" });
  expect(h.rt.live()).toMatchObject({ status: "hibernated", restartPending: false });
  await expectResumedWithNotice(changes);
});

test("a background task blocks the restart until it clears; then the restart resumes the session", async () => {
  await h.send("hi");
  h.driver.last.emit(...ev.fullTurn("sess-1"), ev.background([{ taskId: "t1" }]));
  await h.rt.settled();
  const changes = await saveChange();
  expect(h.driver.last.stopped).toBe(false);
  expect(h.rt.live()).toMatchObject({ restartPending: true, restartWaitingOn: 1 });

  h.driver.last.emit(ev.background([]));
  await h.rt.settled();
  expect(h.driver.starts[0]?.stopped).toBe(true);
  expect((await events()).at(-1)).toMatchObject({ type: "hibernated", reason: "apply_changes" });
  await expectResumedWithNotice(changes);
});

test("an ambient task (a monitor) doesn't block the restart", async () => {
  await h.send("hi");
  h.driver.last.emit(...ev.fullTurn("sess-1"), ev.background([{ taskId: "m1", ambient: true }]));
  await h.rt.settled();
  const changes = await saveChange();
  expect(h.driver.starts[0]?.stopped).toBe(true);
  expect((await events()).at(-1)).toMatchObject({ type: "hibernated", reason: "apply_changes" });
  await expectResumedWithNotice(changes);
});

test("a forced restart mid-turn (a crash) recovers on the same session", async () => {
  await idle();
  await h.send("work");
  h.driver.last.emit(ev.turn());
  await h.rt.settled();
  await saveChange(); // a restart pending behind the turn doesn't change the recovery
  h.driver.last.exit(137);
  await h.rt.settled();
  expect(h.driver.starts).toHaveLength(2);
  expect(h.driver.last.opts.resumeSessionId).toBe("sess-1");
  const started = (await events()).filter((e) => e.type === "process_started");
  expect(started.at(-1)).toMatchObject({ reason: "crash_recovery", resumed: true });
});
