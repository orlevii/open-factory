import type { ViewportServerMessage } from "@open-factory/shared";
import { viewportServerMessageSchema } from "@open-factory/shared";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { TakeoverRefusedError } from "../agents/errors.ts";
import type { TakeoverEnded, TakeoverState } from "../agents/takeover.ts";
import {
  type SessionRuntime,
  type ViewerHandle,
  type ViewerUser,
  ViewportSessions,
} from "./sessions.ts";

const AGENT = "agent-1";
const MIN = 60_000;
const T0 = new Date("2026-12-03T10:00:00.000Z");

const ADA: ViewerUser = { id: "u-ada", ref: "adaref", name: "Ada Lovelace" };
const BOB: ViewerUser = { id: "u-bob", ref: "bobref", name: "Bob Smith" };
const CY: ViewerUser = { id: "u-cy", ref: "cyref", name: "Cy Young" };
const mention = (u: ViewerUser) => `<@${u.ref}>`;

type Listener = (s: TakeoverState | undefined, ended?: TakeoverEnded) => void;
type Deferred = { resolve: () => void; promise: Promise<void> };

/** The runtime boundary: the takeover handshake as `AgentRuntime` exposes it, with what it was asked recorded. */
/** What a Stop and take over is stopping, in the fake runtime. */
const STOPPING = [{ taskId: "t1", description: "watcher" }];

class FakeRuntime implements SessionRuntime {
  takeover?: TakeoverState;
  readonly listeners = new Set<Listener>();
  readonly log: string[] = [];
  readonly begins: Parameters<SessionRuntime["beginTakeover"]>[0][] = [];
  readonly ends: Parameters<SessionRuntime["endTakeover"]>[0][] = [];
  readonly moves: Parameters<SessionRuntime["recordDriverMoved"]>[0][] = [];
  /** What the next beginTakeover does: hold at once, stay pausing, or throw (a refusal or a failed job). */
  next: "held" | "pausing" | Error = "held";
  /** What a takeover that stays pausing waits for. */
  nextPausingFor: NonNullable<TakeoverState["pausingFor"]> = "turn";
  /** Stop and take over upgrades the runtime accepted (§5.2): the same driver, stopBackground, while pausing. */
  readonly upgrades: Parameters<SessionRuntime["beginTakeover"]>[0][] = [];
  /** When set, beginTakeover waits for it (a slow runtime job). */
  gate?: Deferred;
  /** When set, endTakeover waits for it. */
  endGate?: Deferred;
  endFails?: Error;

  async beginTakeover(t: Parameters<SessionRuntime["beginTakeover"]>[0]) {
    this.log.push("begin:start");
    this.begins.push(t);
    if (this.gate) await this.gate.promise;
    if (this.next instanceof Error) throw this.next;
    const on = this.takeover;
    if (on && on.by === t.by && t.stopBackground && on.phase === "pausing") {
      // The runtime upgrades in place and answers with the existing state, now stopping (no event).
      this.upgrades.push(t);
      on.stopping ??= STOPPING;
      return { ...on };
    }
    if (on) throw new TakeoverRefusedError("driver_present", "taken");
    const s: TakeoverState = {
      by: t.by,
      name: t.name,
      since: new Date(),
      phase: this.next === "held" ? "held" : "pausing",
      ...(this.next === "pausing" ? { pausingFor: this.nextPausingFor } : {}),
      ...(this.next === "pausing" && t.stopBackground ? { stopping: STOPPING } : {}),
      skipped: [],
    };
    this.takeover = s;
    this.notify();
    this.log.push("begin:end");
    return { ...s };
  }

  async endTakeover(e: Parameters<SessionRuntime["endTakeover"]>[0]) {
    this.log.push("end");
    if (this.endGate) await this.endGate.promise;
    if (this.endFails) throw this.endFails;
    if (!this.takeover) return;
    this.ends.push(e);
    this.takeover = undefined;
    this.notify({ reason: e.reason });
  }

  async recordDriverMoved(m: Parameters<SessionRuntime["recordDriverMoved"]>[0]) {
    this.moves.push(m);
  }

  onTakeover(l: Listener) {
    this.listeners.add(l);
    return () => this.listeners.delete(l);
  }

  /** The agent became quiet. */
  hold() {
    if (!this.takeover) throw new Error("no takeover");
    this.takeover.phase = "held";
    delete this.takeover.pausingFor;
    delete this.takeover.stopping;
    this.notify();
  }

  /** The runtime ended the takeover itself (archive, terminate, a Stop and take over that failed). */
  endFromRuntime(ended: TakeoverEnded) {
    this.takeover = undefined;
    this.notify(ended);
  }

  /** The takeover went away without an event reaching the session (a later endTakeover is then a no-op). */
  dropSilently() {
    this.takeover = undefined;
  }

  private notify(ended?: TakeoverEnded) {
    const s = this.takeover ? { ...this.takeover } : undefined;
    for (const l of this.listeners) l(s, ended);
  }
}

type FakeViewer = ViewerHandle & {
  sent: ViewportServerMessage[];
  inputs: unknown[];
  pings: number;
  closed: boolean;
  last(type: ViewportServerMessage["type"]): ViewportServerMessage | undefined;
  of<T extends ViewportServerMessage["type"]>(
    type: T,
  ): Extract<ViewportServerMessage, { type: T }>[];
  control(): Extract<ViewportServerMessage, { type: "control" }>;
};

let n = 0;
const viewer = (user: ViewerUser): FakeViewer => {
  const v: FakeViewer = {
    socketId: `s${++n}`,
    user,
    sent: [],
    inputs: [],
    pings: 0,
    closed: false,
    send(m) {
      // Every message must be what the wire schema accepts (refused.background is strict).
      expect(viewportServerMessageSchema.safeParse(m).success).toBe(true);
      v.sent.push(m);
    },
    sendInput(i) {
      v.inputs.push(i);
    },
    ping() {
      v.pings++;
    },
    close() {
      v.closed = true;
    },
    last: (type) => v.sent.filter((m) => m.type === type).at(-1),
    of: (type) => v.sent.filter((m) => m.type === type) as never,
    control: () => {
      const c = v.last("control");
      if (c?.type !== "control") throw new Error("no control message");
      return c;
    },
  };
  return v;
};

const deferred = (): Deferred => {
  let resolve = () => {};
  const promise = new Promise<void>((r) => (resolve = r));
  return { promise, resolve: () => resolve() };
};

const KEY = { type: "key", event: "down", key: "a", text: "a" } as const;

let rt: FakeRuntime;
let logged: unknown[][];
let sessions: ViewportSessions;

beforeEach(() => {
  vi.useFakeTimers({ now: T0 });
  rt = new FakeRuntime();
  logged = [];
  const log = (...args: unknown[]) => {
    logged.push(args);
  };
  sessions = new ViewportSessions({
    runtimeOf: async () => rt,
    log: { error: log, warn: log },
  });
});

afterEach(() => {
  vi.useRealTimers();
});

/** Attach and let the agent's queued work run. */
const attach = async (user: ViewerUser) => {
  const v = viewer(user);
  const detach = sessions.attach(AGENT, v);
  await sessions.settled(AGENT);
  return Object.assign(v, { detach });
};

/** Handle a message, then let what it set off (the runtime's events) run. */
const send = async (v: ViewerHandle, msg: Parameters<ViewportSessions["handle"]>[2]) => {
  await sessions.handle(AGENT, v.socketId, msg);
  await sessions.settled(AGENT);
};

/** Advance the fake clock, then let any work its timers queued run. */
const advance = async (ms: number) => {
  await vi.advanceTimersByTimeAsync(ms);
  await sessions.settled(AGENT);
};

/** Keep a socket answering pings, so only the timers under test fire. */
const answerPings = (...vs: FakeViewer[]) => {
  for (const v of vs) {
    const ping = v.ping.bind(v);
    v.ping = () => {
      ping();
      queueMicrotask(() => sessions.pong(AGENT, v.socketId));
    };
  }
};

describe("take over", () => {
  test("take over makes the socket the driver and holds when the runtime holds", async () => {
    rt.next = "pausing";
    const ada = await attach(ADA);
    const bob = await attach(BOB);
    await send(ada, { type: "take_over", device: "MacBook · Chrome" });

    expect(rt.begins).toEqual([
      { by: mention(ADA), name: "Ada Lovelace", device: "MacBook · Chrome" },
    ]);
    expect(ada.control()).toMatchObject({
      phase: "pausing",
      you: "driver",
      pausingFor: "turn",
      driver: { ref: "adaref", name: "Ada Lovelace", since: T0.toISOString() },
    });
    expect(bob.control()).toMatchObject({
      phase: "pausing",
      you: "viewer",
      driver: { ref: "adaref" },
    });

    rt.hold();
    await sessions.settled(AGENT);
    expect(ada.control()).toMatchObject({ phase: "driving", you: "driver" });
    expect(ada.control().pausingFor).toBeUndefined();
    expect(bob.control()).toMatchObject({ phase: "driving", you: "viewer" });
  });

  test("a runtime that holds at once makes the drive start driving", async () => {
    const ada = await attach(ADA);
    await send(ada, { type: "take_over" });
    expect(ada.control()).toMatchObject({ phase: "driving", you: "driver" });
    await send(ada, KEY);
    expect(ada.inputs).toEqual([KEY]);
  });

  test("a second user's take over is refused driver_present", async () => {
    const ada = await attach(ADA);
    const bob = await attach(BOB);
    const cy = await attach(CY);
    await send(ada, { type: "take_over" });
    await send(bob, { type: "take_over" });

    expect(bob.last("refused")).toEqual({ type: "refused", code: "driver_present" });
    expect(ada.of("refused")).toEqual([]);
    expect(cy.of("refused")).toEqual([]);
    expect(rt.begins).toHaveLength(1);
    expect(bob.control()).toMatchObject({
      phase: "driving",
      you: "viewer",
      driver: { ref: "adaref" },
    });
    expect(ada.control()).toMatchObject({ you: "driver" });
  });

  test("a background_work refusal goes to that socket only, with the task list and no command", async () => {
    rt.next = new TakeoverRefusedError("background_work", "busy", [
      {
        taskId: "t1",
        description: "npm run dev",
        kind: "shell",
        command: "npm run dev --token=abc",
      } as never,
    ]);
    const ada = await attach(ADA);
    const bob = await attach(BOB);
    await send(ada, { type: "take_over" });

    expect(ada.last("refused")).toEqual({
      type: "refused",
      code: "background_work",
      background: [{ taskId: "t1", kind: "shell", description: "npm run dev" }],
    });
    expect(bob.of("refused")).toEqual([]);
    expect(ada.control()).toMatchObject({ phase: "watching", driver: null, you: "viewer" });

    // The refused driver was cleared: someone else can take over.
    rt.next = "held";
    await send(bob, { type: "take_over" });
    expect(bob.control()).toMatchObject({ phase: "driving", you: "driver" });
  });

  test("take_over passes stopBackground to the runtime", async () => {
    const ada = await attach(ADA);
    await send(ada, { type: "take_over", stopBackground: true });
    expect(rt.begins[0]).toMatchObject({ stopBackground: true });
  });

  test("a fresh Stop and take over says stopping to every socket while pausing; a plain one doesn't", async () => {
    rt.next = "pausing";
    const ada = await attach(ADA);
    const bob = await attach(BOB);
    await send(ada, { type: "take_over" });
    expect(ada.control().stopping).toBeUndefined();
    expect(bob.control().stopping).toBeUndefined();
    await send(ada, { type: "hand_back" });

    await send(ada, { type: "take_over", stopBackground: true });
    expect(ada.control()).toMatchObject({ phase: "pausing", you: "driver", stopping: true });
    expect(bob.control()).toMatchObject({ phase: "pausing", you: "viewer", stopping: true });
    rt.hold();
    await sessions.settled(AGENT);
    expect(bob.control()).toMatchObject({ phase: "driving" });
    expect(bob.control().stopping).toBeUndefined();
  });

  test("a Stop and take over that failed sends refused stop_failed to the driver that asked", async () => {
    rt.next = "pausing";
    const ada = await attach(ADA);
    const bob = await attach(BOB);
    await send(ada, { type: "take_over", stopBackground: true });
    rt.endFromRuntime({
      refused: "stop_failed",
      background: [{ taskId: "t1", description: "watcher", kind: "monitor" }],
    });
    await sessions.settled(AGENT);

    expect(ada.last("refused")).toEqual({
      type: "refused",
      code: "stop_failed",
      background: [{ taskId: "t1", kind: "monitor", description: "watcher" }],
    });
    expect(bob.of("refused")).toEqual([]);
    expect(bob.of("handed_back")).toEqual([]);
    expect(bob.control()).toMatchObject({ phase: "watching", driver: null });
  });
});

describe("Stop and take over while pausing (upgrade)", () => {
  const WATCHER = [{ taskId: "t1", description: "watcher", kind: "monitor" as const }];

  /** Ada's plain take over is waiting on a background task the interrupted turn started. */
  const pausingForTasks = async () => {
    rt.next = "pausing";
    rt.nextPausingFor = "tasks";
    const ada = await attach(ADA);
    const bob = await attach(BOB);
    await send(ada, { type: "take_over", device: "MacBook · Chrome" });
    expect(ada.control()).toMatchObject({ phase: "pausing", pausingFor: "tasks", you: "driver" });
    return { ada, bob };
  };

  test("stopBackground from the driver's own socket upgrades the takeover with no hand-back", async () => {
    const { ada, bob } = await pausingForTasks();
    await send(ada, { type: "take_over", stopBackground: true });

    expect(rt.begins).toHaveLength(2);
    expect(rt.begins[1]).toMatchObject({ by: mention(ADA), stopBackground: true });
    expect(rt.upgrades).toHaveLength(1);
    expect(rt.ends).toEqual([]);
    expect(rt.moves).toEqual([]);
    for (const v of [ada, bob]) expect(v.of("handed_back")).toEqual([]);
    expect(ada.of("refused")).toEqual([]);
    expect(ada.control()).toMatchObject({
      phase: "pausing",
      pausingFor: "tasks",
      you: "driver",
      driver: { ref: "adaref", since: T0.toISOString() },
    });

    // Held once the tasks stop, through the existing events.
    rt.hold();
    await sessions.settled(AGENT);
    expect(ada.control()).toMatchObject({ phase: "driving", you: "driver" });
    expect(bob.control()).toMatchObject({ phase: "driving", you: "viewer" });
  });

  test("an upgrade tells every socket the stop is under way, once, until held", async () => {
    const { ada, bob } = await pausingForTasks();
    expect(ada.control().stopping).toBeUndefined();
    expect(bob.control().stopping).toBeUndefined();
    const before = bob.of("control").length;
    await send(ada, { type: "take_over", stopBackground: true });

    expect(ada.control()).toMatchObject({ phase: "pausing", you: "driver", stopping: true });
    expect(bob.control()).toMatchObject({ phase: "pausing", you: "viewer", stopping: true });
    expect(bob.of("control")).toHaveLength(before + 1);
    // A repeat is no change, so no broadcast.
    await send(ada, { type: "take_over", stopBackground: true });
    expect(bob.of("control")).toHaveLength(before + 1);

    rt.hold();
    await sessions.settled(AGENT);
    for (const v of [ada, bob]) {
      expect(v.control()).toMatchObject({ phase: "driving" });
      expect(v.control().stopping).toBeUndefined();
    }
  });

  test("a repeated upgrade changes nothing", async () => {
    const { ada, bob } = await pausingForTasks();
    await send(ada, { type: "take_over", stopBackground: true });
    await send(ada, { type: "take_over", stopBackground: true });

    expect(rt.ends).toEqual([]);
    expect(rt.moves).toEqual([]);
    expect(ada.of("refused")).toEqual([]);
    expect(bob.of("handed_back")).toEqual([]);
    expect(ada.control()).toMatchObject({ phase: "pausing", pausingFor: "tasks", you: "driver" });
  });

  test("take_over without stopBackground from the driver while pausing changes nothing", async () => {
    const { ada } = await pausingForTasks();
    await send(ada, { type: "take_over" });

    expect(rt.begins).toHaveLength(1);
    expect(ada.of("refused")).toEqual([]);
    expect(ada.control()).toMatchObject({ phase: "pausing", pausingFor: "tasks", you: "driver" });
  });

  test("stopBackground from another socket of the driver's user is Drive here, not an upgrade", async () => {
    const { ada } = await pausingForTasks();
    const phone = await attach(ADA);
    await send(phone, { type: "take_over", stopBackground: true, device: "iPhone · Safari" });

    expect(rt.begins).toHaveLength(1);
    expect(rt.moves).toEqual([
      { by: mention(ADA), from: "MacBook · Chrome", to: "iPhone · Safari" },
    ]);
    expect(phone.control()).toMatchObject({ phase: "pausing", you: "driver" });
    expect(ada.control()).toMatchObject({ phase: "pausing", you: "viewer" });

    // That socket can then upgrade with a second one.
    await send(phone, { type: "take_over", stopBackground: true });
    expect(rt.upgrades).toEqual([
      expect.objectContaining({ by: mention(ADA), stopBackground: true }),
    ]);
  });

  test("stopBackground from another user while pausing is refused driver_present", async () => {
    const { ada, bob } = await pausingForTasks();
    await send(bob, { type: "take_over", stopBackground: true });

    expect(bob.last("refused")).toEqual({ type: "refused", code: "driver_present" });
    expect(rt.begins).toHaveLength(1);
    expect(ada.control()).toMatchObject({ phase: "pausing", you: "driver" });
  });

  test("an upgrade's stop_failed refuses the driver and goes back to watching", async () => {
    const { ada, bob } = await pausingForTasks();
    await send(ada, { type: "take_over", stopBackground: true });
    rt.endFromRuntime({ refused: "stop_failed", background: WATCHER });
    await sessions.settled(AGENT);

    expect(ada.of("refused")).toEqual([
      {
        type: "refused",
        code: "stop_failed",
        background: [{ taskId: "t1", kind: "monitor", description: "watcher" }],
      },
    ]);
    expect(bob.of("refused")).toEqual([]);
    for (const v of [ada, bob]) {
      expect(v.of("handed_back")).toEqual([]);
      expect(v.control()).toMatchObject({ phase: "watching", driver: null, you: "viewer" });
    }
    // The drive's timers went with it: nothing hands back later.
    await advance(15 * MIN);
    expect(rt.ends).toEqual([]);
  });

  test("an upgrade the runtime refuses keeps the drive as it was", async () => {
    const { ada, bob } = await pausingForTasks();
    rt.next = new TakeoverRefusedError("driver_present", "held meanwhile");
    await send(ada, { type: "take_over", stopBackground: true });

    expect(ada.of("refused")).toEqual([]);
    expect(rt.ends).toEqual([]);
    expect(ada.control()).toMatchObject({ phase: "pausing", you: "driver" });
    expect(bob.control()).toMatchObject({ phase: "pausing", driver: { ref: "adaref" } });
  });

  test("input stays refused pausing after an upgrade, until held", async () => {
    const { ada } = await pausingForTasks();
    await send(ada, { type: "take_over", stopBackground: true });
    await send(ada, KEY);
    expect(ada.of("error")).toEqual([{ type: "error", code: "pausing" }]);
    expect(ada.inputs).toEqual([]);
  });

  test("stopBackground from the driver's socket while driving changes nothing", async () => {
    rt.next = "held";
    const ada = await attach(ADA);
    await send(ada, { type: "take_over" });
    expect(ada.control()).toMatchObject({ phase: "driving", you: "driver" });
    await send(ada, { type: "take_over", stopBackground: true });

    expect(rt.begins).toHaveLength(1);
    expect(ada.control()).toMatchObject({ phase: "driving", you: "driver" });
  });

  /**
   * The runtime ended the takeover (its 10 s stop timer) just before the upgrade's job ran: the upgrade starts a
   * fresh Stop and take over, and the old takeover's `stop_failed` is queued behind the upgrade step.
   */
  const upgradeAfterRuntimeEnd = async () => {
    const { ada, bob } = await pausingForTasks();
    await advance(10_000);
    const since = new Date(T0.getTime() + 10_000).toISOString();
    const upgrading = sessions.handle(AGENT, ada.socketId, {
      type: "take_over",
      stopBackground: true,
    });
    rt.endFromRuntime({ refused: "stop_failed", background: WATCHER });
    await upgrading;
    await sessions.settled(AGENT);
    return { ada, bob, since };
  };

  test("an upgrade that finds the takeover gone adopts the fresh one as the drive", async () => {
    const { ada, bob, since } = await upgradeAfterRuntimeEnd();

    expect(rt.upgrades).toEqual([]);
    expect(rt.takeover).toMatchObject({ by: mention(ADA), phase: "pausing" });
    expect(ada.control()).toMatchObject({
      phase: "pausing",
      pausingFor: "tasks",
      you: "driver",
      driver: { ref: "adaref", since },
    });
    expect(bob.control()).toMatchObject({ phase: "pausing", you: "viewer", driver: { since } });
    // The fresh takeover is already stopping, so the stop stays under way for every window.
    for (const v of [ada, bob]) expect(v.control().stopping).toBe(true);
    for (const v of [ada, bob]) expect(v.of("handed_back")).toEqual([]);

    // A relay driver owns it: held through the events, and the new drive's idle timer hands it back.
    rt.hold();
    await sessions.settled(AGENT);
    expect(ada.control()).toMatchObject({ phase: "driving", you: "driver" });
    answerPings(ada, bob);
    await advance(10 * MIN);
    expect(rt.ends).toEqual([{ by: "@factory", reason: "idle" }]);
  });

  test("the old takeover's stop_failed after an adoption is told but ends nothing", async () => {
    const { ada, bob } = await upgradeAfterRuntimeEnd();

    // The first stop did fail: the driver hears it, after the new drive's control.
    expect(ada.of("refused")).toEqual([
      {
        type: "refused",
        code: "stop_failed",
        background: [{ taskId: "t1", kind: "monitor", description: "watcher" }],
      },
    ]);
    const refusedAt = ada.sent.findIndex((m) => m.type === "refused");
    expect(ada.sent.slice(0, refusedAt).at(-1)).toMatchObject({
      type: "control",
      phase: "pausing",
    });
    expect(bob.of("refused")).toEqual([]);
    expect(rt.ends).toEqual([]);
    expect(ada.control()).toMatchObject({ phase: "pausing", you: "driver" });
    expect(bob.control()).toMatchObject({ phase: "pausing", driver: { ref: "adaref" } });
  });

  test("a stop_failed reaches every socket of the driver's user, and no one else", async () => {
    const { ada, bob } = await pausingForTasks();
    const phone = await attach(ADA);
    rt.endFromRuntime({ refused: "stop_failed", background: WATCHER });
    await sessions.settled(AGENT);

    for (const v of [ada, phone]) expect(v.of("refused")).toHaveLength(1);
    expect(bob.of("refused")).toEqual([]);
  });

  test("a stop_failed during the grace is told to the driver's user on a reattach within 30 s", async () => {
    const { ada, bob } = await pausingForTasks();
    answerPings(bob);
    ada.detach();
    await sessions.settled(AGENT);
    rt.endFromRuntime({ refused: "stop_failed", background: WATCHER });
    await sessions.settled(AGENT);
    expect(bob.control()).toMatchObject({ phase: "watching" });
    expect(bob.of("refused")).toEqual([]);

    await advance(20_000);
    const cy = await attach(CY);
    expect(cy.of("refused")).toEqual([]);
    const again = await attach(ADA);
    expect(again.control()).toMatchObject({ phase: "watching" });
    expect(again.of("refused")).toHaveLength(1);
    // Told once.
    const twice = await attach(ADA);
    expect(twice.of("refused")).toEqual([]);
  });

  test("a grace stop_failed is not told after 30 s", async () => {
    const { ada } = await pausingForTasks();
    ada.detach();
    await sessions.settled(AGENT);
    rt.endFromRuntime({ refused: "stop_failed", background: WATCHER });
    await sessions.settled(AGENT);
    await advance(31_000);
    const again = await attach(ADA);
    expect(again.of("refused")).toEqual([]);
  });
});

describe("input", () => {
  test("a viewer's key is answered not_driver and never forwarded", async () => {
    const ada = await attach(ADA);
    const bob = await attach(BOB);
    await send(ada, { type: "take_over" });
    await send(bob, KEY);
    await send(bob, { type: "mouse", event: "press", x: 1, y: 2, button: "left" });

    expect(bob.of("error")).toEqual([
      { type: "error", code: "not_driver" },
      { type: "error", code: "not_driver" },
    ]);
    expect(ada.inputs).toEqual([]);
    expect(bob.inputs).toEqual([]);
  });

  test("a key with no driver at all is answered not_driver", async () => {
    const bob = await attach(BOB);
    await send(bob, KEY);
    expect(bob.of("error")).toEqual([{ type: "error", code: "not_driver" }]);
    expect(bob.inputs).toEqual([]);
  });

  test("input during pausing is answered pausing", async () => {
    rt.next = "pausing";
    const ada = await attach(ADA);
    await send(ada, { type: "take_over" });
    await send(ada, KEY);

    expect(ada.of("error")).toEqual([{ type: "error", code: "pausing" }]);
    expect(ada.inputs).toEqual([]);

    rt.hold();
    await send(ada, KEY);
    expect(ada.inputs).toEqual([KEY]);
  });

  test("typed input and notes never reach a log line", async () => {
    const ada = await attach(ADA);
    await send(ada, { type: "take_over" });
    await send(ada, { type: "key", event: "down", key: "S", text: "S3cret!" });
    rt.endFails = new Error("db down");
    await send(ada, { type: "hand_back", note: "pw is S3cret!" });

    expect(logged.length).toBeGreaterThan(0); // the failed hand-back was logged
    expect(JSON.stringify(logged, (_k, v) => (v instanceof Error ? v.message : v))).not.toContain(
      "S3cret",
    );
  });
});

describe("hand back", () => {
  test("a hand back the runtime fails tells the driver hand_back_failed and keeps the drive", async () => {
    const ada = await attach(ADA);
    const bob = await attach(BOB);
    await send(ada, { type: "take_over" });
    rt.endFails = new Error("db down");
    await send(ada, { type: "hand_back", note: "done" });

    expect(ada.of("error")).toEqual([{ type: "error", code: "hand_back_failed" }]);
    expect(ada.control()).toMatchObject({ phase: "driving", you: "driver" });
    expect(bob.of("error")).toEqual([]);
    expect(bob.of("handed_back")).toEqual([]);
    // It can be tried again.
    rt.endFails = undefined;
    await send(ada, { type: "hand_back", note: "done" });
    expect(rt.ends).toEqual([{ by: mention(ADA), reason: "handed_back", note: "done" }]);
  });

  test("a lone surrogate in the device or the note reaches the runtime as U+FFFD", async () => {
    const ada = await attach(ADA);
    await send(ada, { type: "take_over", device: "Pixel \uD83D" });
    await send(ada, { type: "hand_back", note: "logged in \uDE00 ok" });

    expect(rt.begins[0]?.device).toBe("Pixel \uFFFD");
    expect(rt.ends[0]?.note).toBe("logged in \uFFFD ok");
  });
});

describe("idle", () => {
  test("10 minutes without input hands back with idle, and idleAt is sent at 9", async () => {
    const ada = await attach(ADA);
    const bob = await attach(BOB);
    answerPings(ada, bob);
    await send(ada, { type: "take_over" });

    await advance(9 * MIN - 1000);
    expect(ada.control().idleAt).toBeUndefined();
    await advance(1000);
    // The server's clock comes with it: the client counts the last minute from it, never from its own clock.
    expect(ada.control()).toMatchObject({
      phase: "driving",
      you: "driver",
      now: new Date(T0.getTime() + 9 * MIN).toISOString(),
      idleAt: new Date(T0.getTime() + 10 * MIN).toISOString(),
    });
    expect(bob.of("control").some((c) => c.idleAt)).toBe(false);
    expect(rt.ends).toEqual([]);

    await advance(1 * MIN);
    expect(rt.ends).toEqual([{ by: "@factory", reason: "idle" }]);
    for (const v of [ada, bob]) {
      expect(v.last("handed_back")).toEqual({
        type: "handed_back",
        by: "@factory",
        reason: "idle",
      });
      expect(v.sent.at(-1)).toMatchObject({ type: "control", phase: "watching", driver: null });
    }
  });

  test("keepalive resets idle and is not forwarded", async () => {
    const ada = await attach(ADA);
    answerPings(ada);
    await send(ada, { type: "take_over" });
    await advance(9 * MIN);
    expect(ada.control().idleAt).toBeDefined();

    await send(ada, { type: "keepalive" });
    // The countdown is cleared at once.
    expect(ada.control().idleAt).toBeUndefined();
    expect(ada.inputs).toEqual([]);

    await advance(9 * MIN + 30_000); // past the first deadline
    expect(rt.ends).toEqual([]);
    expect(ada.control().idleAt).toBe(new Date(T0.getTime() + 19 * MIN).toISOString());
    await advance(1 * MIN);
    expect(rt.ends).toEqual([{ by: "@factory", reason: "idle" }]);
  });

  test("input resets idle and is forwarded", async () => {
    const ada = await attach(ADA);
    answerPings(ada);
    await send(ada, { type: "take_over" });
    await advance(8 * MIN);
    await send(ada, { type: "mouse", event: "move", x: 5, y: 5 });
    await advance(8 * MIN);
    expect(rt.ends).toEqual([]);
    expect(ada.inputs).toEqual([{ type: "mouse", event: "move", x: 5, y: 5 }]);
  });

  test("a hand-back's idle timer never ends the next driver's takeover", async () => {
    const ada = await attach(ADA);
    const bob = await attach(BOB);
    answerPings(ada, bob);
    await send(ada, { type: "take_over" });
    await advance(5 * MIN);
    await send(ada, { type: "hand_back" });
    await send(bob, { type: "take_over" });

    await advance(6 * MIN); // past Ada's 10-minute mark
    expect(rt.ends).toEqual([{ by: mention(ADA), reason: "handed_back" }]);
    expect(bob.control()).toMatchObject({ phase: "driving", you: "driver" });
    await advance(4 * MIN);
    expect(rt.ends.at(-1)).toEqual({ by: "@factory", reason: "idle" });
  });
});

describe("disconnect", () => {
  test("a dropped driver hands back after 2 minutes with disconnected", async () => {
    const ada = await attach(ADA);
    const bob = await attach(BOB);
    answerPings(ada, bob);
    await send(ada, { type: "take_over" });
    await advance(1 * MIN);
    ada.detach();
    await sessions.settled(AGENT);

    expect(bob.control()).toMatchObject({
      phase: "grace",
      you: "viewer",
      driver: { ref: "adaref" },
      graceUntil: new Date(T0.getTime() + 3 * MIN).toISOString(),
    });
    await advance(2 * MIN - 1000);
    expect(rt.ends).toEqual([]);
    await advance(1000);
    expect(rt.ends).toEqual([{ by: "@factory", reason: "disconnected" }]);
    expect(bob.last("handed_back")).toEqual({
      type: "handed_back",
      by: "@factory",
      reason: "disconnected",
    });
    expect(bob.control()).toMatchObject({ phase: "watching", driver: null });
  });

  test("the same user reconnecting within the grace drives again", async () => {
    const ada = await attach(ADA);
    answerPings(ada);
    await send(ada, { type: "take_over" });
    ada.detach();
    await advance(1 * MIN);

    const again = await attach(ADA);
    answerPings(again);
    expect(again.control()).toMatchObject({ phase: "driving", you: "driver" });
    expect(again.control().graceUntil).toBeUndefined();
    await advance(2 * MIN);
    expect(rt.ends).toEqual([]);
    await send(again, KEY);
    expect(again.inputs).toEqual([KEY]);
    expect(rt.begins).toHaveLength(1);
    expect(rt.moves).toEqual([]);
  });

  test("another user's socket during the grace stays a viewer", async () => {
    const ada = await attach(ADA);
    await send(ada, { type: "take_over" });
    ada.detach();
    const bob = await attach(BOB);
    expect(bob.control()).toMatchObject({ phase: "grace", you: "viewer" });
    await send(bob, KEY);
    expect(bob.of("error")).toEqual([{ type: "error", code: "not_driver" }]);
  });

  test("a driver that misses two pings is closed and goes to grace", async () => {
    const ada = await attach(ADA);
    const bob = await attach(BOB);
    answerPings(bob);
    await send(ada, { type: "take_over" });

    await advance(20_000);
    expect(ada.pings).toBe(1);
    await advance(20_000);
    expect(ada.closed).toBe(false); // one missed pong
    await advance(20_000);
    expect(ada.closed).toBe(true);
    expect(bob.closed).toBe(false);
    expect(bob.control()).toMatchObject({ phase: "grace", driver: { ref: "adaref" } });

    // The route's own close after that is harmless.
    ada.detach();
    await sessions.settled(AGENT);
    expect(bob.control()).toMatchObject({ phase: "grace" });
  });
});

describe("Drive here", () => {
  test("Drive here moves the drive without a hand-back and records the move with devices", async () => {
    const laptop = await attach(ADA);
    const phone = await attach(ADA);
    answerPings(laptop, phone);
    await send(laptop, { type: "take_over", device: "MacBook · Chrome" });
    await advance(5 * MIN);
    await send(phone, { type: "take_over", device: "iPhone · Safari" });

    expect(rt.moves).toEqual([
      { by: mention(ADA), from: "MacBook · Chrome", to: "iPhone · Safari" },
    ]);
    expect(rt.begins).toHaveLength(1);
    expect(rt.ends).toEqual([]);
    expect(laptop.of("handed_back")).toEqual([]);
    expect(phone.control()).toMatchObject({ phase: "driving", you: "driver" });
    expect(laptop.control()).toMatchObject({
      phase: "driving",
      you: "viewer",
      driver: { ref: "adaref" },
    });

    await send(laptop, KEY);
    expect(laptop.of("error")).toEqual([{ type: "error", code: "not_driver" }]);
    await send(phone, KEY);
    expect(phone.inputs).toEqual([KEY]);

    // The idle timer restarted at the move: Ada's first 10 minutes would have ended at 10 min.
    await advance(9 * MIN);
    expect(rt.ends).toEqual([]);
  });

  test("Drive here during the grace moves the drive and ends the grace", async () => {
    const laptop = await attach(ADA);
    const phone = await attach(ADA);
    answerPings(phone);
    await send(laptop, { type: "take_over", device: "MacBook · Chrome" });
    laptop.detach();
    await sessions.settled(AGENT);
    expect(phone.control()).toMatchObject({ phase: "grace", you: "viewer" });

    await send(phone, { type: "take_over" });
    expect(phone.control()).toMatchObject({ phase: "driving", you: "driver" });
    expect(rt.moves).toEqual([{ by: mention(ADA), from: "MacBook · Chrome" }]);
    await advance(3 * MIN);
    expect(rt.ends).toEqual([]);
  });
});

describe("viewers", () => {
  test("viewers counts distinct humans, excluding the driver", async () => {
    const ada = await attach(ADA);
    await attach(ADA);
    await attach(BOB);
    await attach(BOB);
    const cy = await attach(CY);
    await send(ada, { type: "take_over" });

    expect(ada.control().viewers).toEqual({ count: 2, names: ["Bob Smith", "Cy Young"] });
    expect(cy.control().viewers).toBeUndefined();

    cy.detach();
    await sessions.settled(AGENT);
    expect(ada.control().viewers).toEqual({ count: 1, names: ["Bob Smith"] });
  });
});

describe("hand back", () => {
  test("hand_back while pausing cancels", async () => {
    rt.next = "pausing";
    const ada = await attach(ADA);
    const bob = await attach(BOB);
    await send(ada, { type: "take_over" });
    await send(ada, { type: "hand_back", note: "never mind" });

    expect(rt.ends).toEqual([{ by: mention(ADA), reason: "cancelled" }]);
    expect(bob.last("handed_back")).toEqual({
      type: "handed_back",
      by: mention(ADA),
      reason: "cancelled",
    });
    expect(bob.control()).toMatchObject({ phase: "watching", driver: null });
  });

  test("hand_back while driving ends the takeover with the note", async () => {
    const ada = await attach(ADA);
    const bob = await attach(BOB);
    await send(ada, { type: "take_over" });
    await send(ada, { type: "hand_back", note: "Logged in" });

    expect(rt.ends).toEqual([{ by: mention(ADA), reason: "handed_back", note: "Logged in" }]);
    for (const v of [ada, bob])
      expect(v.last("handed_back")).toEqual({
        type: "handed_back",
        by: mention(ADA),
        reason: "handed_back",
      });
    expect(ada.control()).toMatchObject({ phase: "watching", you: "viewer" });
  });

  test("a viewer's hand_back is answered not_driver and ends nothing", async () => {
    const ada = await attach(ADA);
    const bob = await attach(BOB);
    await send(ada, { type: "take_over" });
    await send(bob, { type: "hand_back" });
    expect(bob.of("error")).toEqual([{ type: "error", code: "not_driver" }]);
    expect(rt.ends).toEqual([]);
  });

  test("a hand_back racing a slow take over waits for it, then cancels", async () => {
    rt.next = "pausing";
    let release = () => {};
    rt.gate = { promise: new Promise<void>((r) => (release = r)), resolve: () => release() };
    const ada = await attach(ADA);
    const taking = send(ada, { type: "take_over" });
    const handing = send(ada, { type: "hand_back" });
    await Promise.resolve();
    rt.gate.resolve();
    await Promise.all([taking, handing]);

    expect(rt.log).toEqual(["begin:start", "begin:end", "end"]);
    expect(rt.ends).toEqual([{ by: mention(ADA), reason: "cancelled" }]);
    expect(ada.of("error")).toEqual([]);
    expect(ada.control()).toMatchObject({ phase: "watching" });
  });
});

describe("agent ended", () => {
  test("an agent_ended takeover end closes every socket", async () => {
    const ada = await attach(ADA);
    const bob = await attach(BOB);
    await send(ada, { type: "take_over" });
    rt.endFromRuntime({ reason: "agent_ended" });
    await sessions.settled(AGENT);

    for (const v of [ada, bob]) {
      expect(v.last("handed_back")).toMatchObject({ type: "handed_back", reason: "agent_ended" });
      expect(v.closed).toBe(true);
    }
    expect(rt.listeners.size).toBe(0);
  });

  test("a take over of an ended agent is refused agent_ended", async () => {
    rt.next = new TakeoverRefusedError("agent_ended", "ended");
    const ada = await attach(ADA);
    await send(ada, { type: "take_over" });
    expect(ada.last("refused")).toEqual({ type: "refused", code: "agent_ended" });
    expect(ada.closed).toBe(false);
  });
});

describe("runtime subscription", () => {
  test("one listener while any socket is attached, none once all have left", async () => {
    const a = await attach(ADA);
    const b = await attach(BOB);
    expect(rt.listeners.size).toBe(1);
    a.detach();
    b.detach();
    await sessions.settled(AGENT);
    expect(rt.listeners.size).toBe(0);
  });

  test("a takeover in its grace keeps the listener until it ends", async () => {
    const ada = await attach(ADA);
    await send(ada, { type: "take_over" });
    ada.detach();
    await sessions.settled(AGENT);
    expect(rt.listeners.size).toBe(1);
    await advance(2 * MIN);
    expect(rt.ends).toEqual([{ by: "@factory", reason: "disconnected" }]);
    expect(rt.listeners.size).toBe(0);
  });
});

describe("driver in step with the runtime", () => {
  test("an endTakeover that resolves without an event still ends the drive", async () => {
    const ada = await attach(ADA);
    const bob = await attach(BOB);
    await send(ada, { type: "take_over" });
    rt.dropSilently();
    await send(ada, { type: "hand_back" });

    expect(bob.last("handed_back")).toEqual({
      type: "handed_back",
      by: mention(ADA),
      reason: "handed_back",
    });
    expect(ada.control()).toMatchObject({ phase: "watching", driver: null });
    await send(ada, KEY);
    expect(ada.inputs).toEqual([]);
    expect(ada.last("error")).toEqual({ type: "error", code: "not_driver" });
    await send(bob, { type: "take_over" });
    expect(rt.begins).toHaveLength(2);
    expect(bob.control()).toMatchObject({ phase: "driving", you: "driver" });
  });

  test("an automatic hand-back that resolves without an event still ends the drive", async () => {
    const ada = await attach(ADA);
    const bob = await attach(BOB);
    answerPings(ada, bob);
    await send(ada, { type: "take_over" });
    rt.dropSilently();
    await advance(10 * MIN);

    expect(bob.last("handed_back")).toEqual({
      type: "handed_back",
      by: "@factory",
      reason: "idle",
    });
    await send(bob, { type: "take_over" });
    expect(rt.begins).toHaveLength(2);
    expect(bob.control()).toMatchObject({ you: "driver" });
  });

  test("a viewer whose send throws stops neither the others nor the drive ending", async () => {
    const ada = await attach(ADA);
    const bad = await attach(BOB);
    const cy = await attach(CY);
    answerPings(ada, bad, cy);
    await send(ada, { type: "take_over" });
    bad.send = () => {
      throw new Error("socket write failed");
    };
    bad.close = () => {
      throw new Error("socket close failed");
    };
    rt.endFromRuntime({ reason: "handed_back" });
    await sessions.settled(AGENT);

    expect(cy.last("handed_back")).toEqual({
      type: "handed_back",
      by: mention(ADA),
      reason: "handed_back",
    });
    expect(cy.control()).toMatchObject({ phase: "watching", driver: null });
    await send(ada, KEY);
    expect(ada.inputs).toEqual([]);
    await send(cy, { type: "take_over" });
    expect(cy.control()).toMatchObject({ you: "driver" });
  });

  test("a socket whose close throws still leaves on missed pings, and agent_ended closes the rest", async () => {
    const ada = await attach(ADA);
    const bad = await attach(BOB);
    const cy = await attach(CY);
    answerPings(ada, cy);
    bad.close = () => {
      throw new Error("socket close failed");
    };
    await advance(60_000);
    await send(ada, { type: "take_over" });
    expect(ada.control().viewers).toEqual({ count: 1, names: ["Cy Young"] });

    const bad2 = await attach(BOB);
    bad2.close = () => {
      throw new Error("socket close failed");
    };
    rt.endFromRuntime({ reason: "agent_ended" });
    await sessions.settled(AGENT);
    expect(ada.closed).toBe(true);
    expect(cy.closed).toBe(true);
    expect(rt.listeners.size).toBe(0);
  });

  test("a take over that fails with a non-refusal error leaves no driver", async () => {
    rt.next = new Error("job failed");
    const ada = await attach(ADA);
    await send(ada, { type: "take_over" });

    expect(ada.of("refused")).toEqual([]);
    expect(ada.control()).toMatchObject({ phase: "watching", driver: null, you: "viewer" });
    await send(ada, KEY);
    expect(ada.last("error")).toEqual({ type: "error", code: "not_driver" });
    expect(ada.inputs).toEqual([]);
  });

  test("a timer callback already queued when its driver was replaced does nothing", async () => {
    const ada = await attach(ADA);
    const bob = await attach(BOB);
    answerPings(ada, bob);
    await send(ada, { type: "take_over" });
    await advance(10 * MIN - 1000);

    // Ada hands back on a slow runtime and Bob takes over behind it; Ada's idle timer fires meanwhile.
    rt.endGate = deferred();
    void sessions.handle(AGENT, ada.socketId, { type: "hand_back" });
    void sessions.handle(AGENT, bob.socketId, { type: "take_over" });
    await vi.advanceTimersByTimeAsync(1000);
    const gate = rt.endGate;
    rt.endGate = undefined;
    gate.resolve();
    await sessions.settled(AGENT);

    expect(rt.ends).toEqual([{ by: mention(ADA), reason: "handed_back" }]);
    expect(rt.log.filter((l) => l === "end")).toHaveLength(1);
    expect(bob.control()).toMatchObject({ phase: "driving", you: "driver" });
    await send(bob, KEY);
    expect(bob.inputs).toEqual([KEY]);
  });

  test("keepalive from a non-driver is not forwarded and does not reset idle", async () => {
    const ada = await attach(ADA);
    const bob = await attach(BOB);
    answerPings(ada, bob);
    await send(ada, { type: "take_over" });
    await advance(9 * MIN);
    await send(bob, { type: "keepalive" });

    expect(bob.inputs).toEqual([]);
    expect(ada.inputs).toEqual([]);
    expect(ada.control().idleAt).toBeDefined();
    await advance(1 * MIN);
    expect(rt.ends).toEqual([{ by: "@factory", reason: "idle" }]);
  });

  test("idle keeps running through the grace: a reconnect does not extend it", async () => {
    const ada = await attach(ADA);
    answerPings(ada);
    await send(ada, { type: "take_over" });
    await advance(9 * MIN);
    ada.detach();
    await advance(30_000);
    const again = await attach(ADA);
    answerPings(again);
    expect(again.control()).toMatchObject({ phase: "driving", you: "driver" });

    await advance(30_000);
    expect(rt.ends).toEqual([{ by: "@factory", reason: "idle" }]);
  });

  test("keepalive while pausing does not reset idle: a wedged pausing still ends", async () => {
    rt.next = "pausing";
    const ada = await attach(ADA);
    answerPings(ada);
    await send(ada, { type: "take_over" });
    await advance(5 * MIN);
    await send(ada, { type: "keepalive" });
    await advance(4 * MIN);
    await send(ada, { type: "keepalive" });
    await advance(1 * MIN);
    expect(rt.ends).toEqual([{ by: "@factory", reason: "idle" }]);
  });
});

/** The manager's side of a Take over (browser spec §7.3, P11): its state, and a start the test settles. */
class FakeBrowser {
  state: "sleeping" | "starting" | "awake" | "unreachable" = "sleeping";
  starts = 0;
  private settle: { resolve: () => void; reject: (e: Error) => void } | undefined;
  ensureAwake() {
    this.starts++;
    this.state = "starting";
    return new Promise<void>((resolve, reject) => {
      this.settle = {
        resolve: () => {
          this.state = "awake";
          resolve();
        },
        reject: (e) => {
          this.state = "unreachable";
          reject(e);
        },
      };
    });
  }
  async awake() {
    this.settle?.resolve();
    await sessions.settled(AGENT);
    await sessions.settled(AGENT);
  }
  async fail() {
    this.settle?.reject(new Error("start_failed"));
    await sessions.settled(AGENT);
    await sessions.settled(AGENT);
  }
}

describe("a Take over starts a sleeping browser (browser spec §7.3, P11)", () => {
  let browser: FakeBrowser;
  beforeEach(() => {
    browser = new FakeBrowser();
    const log = (...args: unknown[]) => {
      logged.push(args);
    };
    sessions = new ViewportSessions({
      runtimeOf: async () => rt,
      log: { error: log, warn: log },
      browser: {
        state: () => browser.state,
        ensureAwake: () => browser.ensureAwake(),
      },
    });
  });

  test("take_over on a sleeping browser sends starting, starts it, and a hibernated agent is held at once (driving)", async () => {
    const ada = await attach(ADA);
    const bob = await attach(BOB);
    await send(ada, { type: "take_over" });

    expect(browser.starts).toBe(1);
    for (const v of [ada, bob])
      expect(v.of("browser")).toEqual([{ type: "browser", state: "starting" }]);
    // A hibernated agent is quiet: the runtime holds at once, so the drive is on while the browser starts.
    expect(ada.control()).toMatchObject({ phase: "driving", you: "driver" });
    // Input while the browser starts has nowhere to go: dropped, not an error.
    await send(ada, KEY);
    expect(ada.inputs).toEqual([]);
    expect(ada.of("error")).toEqual([]);

    await browser.awake();
    expect(ada.control()).toMatchObject({ phase: "driving", you: "driver" });
    await send(ada, KEY);
    expect(ada.inputs).toEqual([KEY]);
    expect(rt.ends).toEqual([]);
  });

  test("an awake browser starts nothing", async () => {
    browser.state = "awake";
    const ada = await attach(ADA);
    await send(ada, { type: "take_over" });
    expect(browser.starts).toBe(0);
    expect(ada.of("browser")).toEqual([]);
  });

  test("a refused take over starts nothing", async () => {
    rt.next = new TakeoverRefusedError("background_work", "busy", []);
    const ada = await attach(ADA);
    await send(ada, { type: "take_over" });
    expect(browser.starts).toBe(0);
  });

  test("hand_back while starting cancels with reason cancelled", async () => {
    const ada = await attach(ADA);
    const bob = await attach(BOB);
    await send(ada, { type: "take_over" });
    await send(ada, { type: "hand_back", note: "never mind" });

    expect(rt.ends).toEqual([{ by: mention(ADA), reason: "cancelled" }]);
    expect(bob.last("handed_back")).toEqual({
      type: "handed_back",
      by: mention(ADA),
      reason: "cancelled",
    });
    expect(ada.control()).toMatchObject({ phase: "watching", driver: null });

    // The start finishing afterwards changes nothing here.
    await browser.awake();
    expect(ada.control()).toMatchObject({ phase: "watching", driver: null });
    expect(rt.ends).toHaveLength(1);
  });

  test("a failed start sends error{start_failed} and ends the takeover as cancelled", async () => {
    const ada = await attach(ADA);
    const bob = await attach(BOB);
    await send(ada, { type: "take_over" });
    await browser.fail();

    expect(ada.of("error")).toEqual([{ type: "error", code: "start_failed" }]);
    expect(bob.of("error")).toEqual([]);
    expect(rt.ends).toEqual([{ by: mention(ADA), reason: "cancelled" }]);
    for (const v of [ada, bob]) {
      expect(v.last("handed_back")).toEqual({
        type: "handed_back",
        by: mention(ADA),
        reason: "cancelled",
      });
      expect(v.control()).toMatchObject({ phase: "watching", driver: null });
    }
    // Not wedged: a new take over starts it again.
    await send(ada, { type: "take_over" });
    expect(browser.starts).toBe(2);
    expect(ada.control()).toMatchObject({ phase: "driving", you: "driver" });
  });

  test("the driver's take_over on a browser that went down tries starting it again (Retry)", async () => {
    browser.state = "awake";
    const ada = await attach(ADA);
    await send(ada, { type: "take_over" });
    browser.state = "unreachable";
    await send(ada, { type: "take_over" });
    expect(browser.starts).toBe(1);
    expect(ada.of("browser")).toEqual([{ type: "browser", state: "starting" }]);
    // A second one while it starts starts nothing more.
    await send(ada, { type: "take_over" });
    expect(browser.starts).toBe(1);
    await browser.awake();
    expect(ada.control()).toMatchObject({ phase: "driving", you: "driver" });
  });
});

describe("browser commands (browser spec §7.3)", () => {
  const COMMANDS = [
    { type: "tab_activate", id: "T1" },
    { type: "tab_close", id: "T1" },
    { type: "navigate", url: "example.com" },
    { type: "paste", text: "hunter2" },
    { type: "hit", x: 1, y: 2 },
  ] as const;

  test("tab_activate/tab_close/navigate/paste from a viewer get not_driver", async () => {
    const ada = await attach(ADA);
    const bob = await attach(BOB);
    await send(ada, { type: "take_over" });
    for (const c of COMMANDS) await send(bob, c);
    expect(bob.of("error")).toEqual(COMMANDS.map(() => ({ type: "error", code: "not_driver" })));
    expect(bob.inputs).toEqual([]);
    expect(ada.inputs).toEqual([]);

    // The driver's go through, and count as activity.
    for (const c of COMMANDS) await send(ada, c);
    expect(ada.inputs).toEqual([...COMMANDS]);
  });

  test("a command while pausing is answered pausing", async () => {
    rt.next = "pausing";
    const ada = await attach(ADA);
    await send(ada, { type: "take_over" });
    await send(ada, { type: "paste", text: "x" });
    expect(ada.of("error")).toEqual([{ type: "error", code: "pausing" }]);
    expect(ada.inputs).toEqual([]);
  });
});

describe("the drive's changes, for the view's input", () => {
  test("a take over, a Drive here and a hand back each tell onDriveChange", async () => {
    const changes: string[] = [];
    sessions = new ViewportSessions({
      runtimeOf: async () => rt,
      log: { error: () => {}, warn: () => {} },
      onDriveChange: (agentId) => void changes.push(agentId),
    });
    const laptop = await attach(ADA);
    const phone = await attach(ADA);
    answerPings(laptop, phone);
    await send(laptop, { type: "take_over" });
    expect(changes).toEqual([AGENT]);
    await send(phone, { type: "take_over" });
    expect(changes).toEqual([AGENT, AGENT]);
    await send(phone, { type: "hand_back" });
    expect(changes).toEqual([AGENT, AGENT, AGENT]);
  });
});
