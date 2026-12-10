import { afterAll, afterEach, beforeAll, beforeEach, expect, test, vi } from "vitest";
import { ev } from "./testing/fake-driver.ts";
import { RuntimeHarness } from "./testing/runtime-harness.ts";

// S10 §8.2, AC4, Q8: the factory default warm window is read live, and a settings change re-arms an armed warm timer
// (only for a snapshot that omits the window).
const h = new RuntimeHarness();
beforeAll(async () => {
  await h.setup();
});
afterAll(() => h.close());

const settings = { warm: 70 };
const getters = {
  defaultWarmWindowMinutes: () => settings.warm,
};

// The store's stamps are strictly increasing across tests, so each test's fake clock starts after the last one ended.
let clockEnd = 0;
beforeEach(() => {
  // Only timers and the clock: setImmediate (settled()) and the DB driver keep running for real.
  vi.useFakeTimers({
    toFake: ["setTimeout", "clearTimeout", "Date"],
    now: Math.max(Date.now(), clockEnd + 1_000),
  });
  settings.warm = 70;
});
afterEach(() => {
  clockEnd = Date.now();
  vi.useRealTimers();
});

const MIN = 60_000;
const tick = async (ms: number) => {
  await vi.advanceTimersByTimeAsync(ms);
  await h.rt.settled();
};
/** A started, idle process on session sess-1: the warm timer is armed when this returns. */
async function idle() {
  await h.send("hi");
  h.driver.last.emit(...ev.fullTurn("sess-1"));
  await h.rt.settled();
}
const hibernated = async () =>
  (await h.store.after(h.agentId, 0, 1000)).some((e) => e.event.type === "hibernated");
const change = async (patch: Partial<typeof settings>) => {
  Object.assign(settings, patch);
  await h.rt.settingsChanged();
  await h.rt.settled();
};

test("a snapshot without a warm window hibernates after the factory default", async () => {
  settings.warm = 5;
  await h.makeRuntime({ ...getters });
  await idle();
  await tick(5 * MIN - 1_000);
  expect(h.driver.last.stopped).toBe(false);
  await tick(1_000);
  expect(h.driver.last.stopped).toBe(true);
  expect(await hibernated()).toBe(true);
});

test("lowering the default re-arms the armed timer from when it was armed", async () => {
  await h.makeRuntime({ ...getters });
  await idle();
  await tick(3 * MIN);
  await change({ warm: 10 });
  await tick(7 * MIN - 1_000);
  expect(h.driver.last.stopped).toBe(false);
  await tick(1_000);
  expect(h.driver.last.stopped).toBe(true);
  expect(await hibernated()).toBe(true);
});

test("a default already past since the timer was armed hibernates at once", async () => {
  await h.makeRuntime({ ...getters });
  await idle();
  await tick(3 * MIN);
  await change({ warm: 2 });
  await tick(0);
  expect(h.driver.last.stopped).toBe(true);
  expect(await hibernated()).toBe(true);
});

test("raising the default re-arms for the longer window", async () => {
  settings.warm = 5;
  await h.makeRuntime({ ...getters });
  await idle();
  await tick(3 * MIN);
  await change({ warm: 20 });
  await tick(17 * MIN - 1_000);
  expect(h.driver.last.stopped).toBe(false);
  await tick(1_000);
  expect(h.driver.last.stopped).toBe(true);
});

test("a snapshot that holds 70 keeps its window", async () => {
  await h.makeRuntime({ ...getters, warmWindowMinutes: 70 });
  await idle();
  await tick(3 * MIN);
  await change({ warm: 2 });
  await tick(0);
  expect(h.driver.last.stopped).toBe(false);
  await tick(67 * MIN - 1_000);
  expect(h.driver.last.stopped).toBe(false);
  await tick(1_000);
  expect(h.driver.last.stopped).toBe(true);
});
