import type { AddressInfo } from "node:net";
import { schema } from "@open-factory/db";
import type { ViewportServerMessage } from "@open-factory/shared";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, test, vi } from "vitest";
import WebSocket from "ws";
import { containerName, LABEL_AGENT_ID } from "../runtime/docker/containers.ts";
import { FakeDockerClient } from "../runtime/docker/testing/fake-docker.ts";
import { makeTestApp, runtimeOf, signUp, TEST_ORIGIN } from "../test/helpers.ts";
import { UNKNOWN_REF } from "../test/principals.ts";
import { ViewportSessions } from "./sessions.ts";
import { ViewportStore } from "./store.ts";
import {
  type FakeStream,
  type HalfOpenStream,
  startFakeStream,
  startHalfOpenStream,
} from "./testing/fake-stream.ts";

const STATUS_TIMEOUT_MS = 1000;

let t: Awaited<ReturnType<typeof makeTestApp>>;
let base: string;
let or: Awaited<ReturnType<typeof signUp>>;
let ada: Awaited<ReturnType<typeof signUp>>;
let store: ViewportStore;
const lines: string[] = [];
const fakes: FakeStream[] = [];
const halfOpens: HalfOpenStream[] = [];
let seq = 0;
/** The daemon Docker agents' containers live in. */
const docker = new FakeDockerClient();

beforeAll(async () => {
  t = await makeTestApp({
    logStream: { write: (s) => void lines.push(s) },
    logLevel: "debug",
    viewportStatusTimeoutMs: STATUS_TIMEOUT_MS,
    docker,
  });
  or = await signUp(t.app, { handle: "or", name: "Or Levi" });
  ada = await signUp(t.app, { handle: "ada", name: "Ada" });
  store = new ViewportStore(t.db, (ref) => t.app.configStore.runtimeOf(ref));
  await t.app.listen({ port: 0, host: "127.0.0.1" });
  base = `ws://127.0.0.1:${(t.app.server.address() as AddressInfo).port}`;
});
afterAll(async () => {
  docker.killAll();
  for (const f of fakes) await f.close();
  for (const f of halfOpens) await f.close();
  await t.close();
});

const fake = async (opts?: { status?: boolean }) => {
  const f = await startFakeStream(opts);
  fakes.push(f);
  return f;
};

/** A fresh agent with its viewport on a fresh fake stream. */
async function agentWithViewport(opts?: { status?: boolean }) {
  seq += 1;
  const row = await t.seedAgent({ handle: `browser-${seq}` });
  const f = await fake(opts);
  await store.upsert(row.id, { kind: "agent-browser", port: f.port });
  return { id: row.id, ref: row.ref, handle: row.handle, fake: f };
}

type Viewer = {
  ws: WebSocket;
  msgs: ViewportServerMessage[];
  until(pred: (m: ViewportServerMessage) => boolean): Promise<ViewportServerMessage>;
  closed: Promise<number>;
  send(m: unknown): void;
};

const asOr = () => ({ cookie: or.cookie, origin: TEST_ORIGIN });
const orActor = () => ({ kind: "human" as const, ref: or.user.ref, handle: "or" });

/** Runs `then` inside the next call of `runtimes.load` for this agent: the route's last check before the upgrade. */
function duringNextLoad(agentId: string, then: () => Promise<unknown>) {
  const load = t.app.runtimes.load.bind(t.app.runtimes);
  const spy = vi.spyOn(t.app.runtimes, "load").mockImplementation(async (id) => {
    const rt = await load(id);
    if (id === agentId) {
      spy.mockRestore();
      await then();
    }
    return rt;
  });
}

function open(ref: string, headers: Record<string, string> = asOr(), query = ""): Promise<Viewer> {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(`${base}/api/agents/${ref}/viewport${query}`, { headers });
    const msgs: ViewportServerMessage[] = [];
    ws.on("message", (d) => msgs.push(JSON.parse(String(d))));
    const closed = new Promise<number>((r) => ws.once("close", (code) => r(code)));
    ws.once("open", () =>
      resolve({
        ws,
        msgs,
        closed,
        send: (m) => ws.send(typeof m === "string" ? m : JSON.stringify(m)),
        until: async (pred) => {
          await expect.poll(() => msgs.some(pred), { timeout: 5000 }).toBe(true);
          return msgs.find(pred) as ViewportServerMessage;
        },
      }),
    );
    ws.once("unexpected-response", (_req, res) => {
      let body = "";
      res.on("data", (c: Buffer) => {
        body += String(c);
      });
      res.on("end", () => reject(Object.assign(new Error(`status ${res.statusCode}`), { body })));
    });
    ws.once("error", reject);
  });
}

const connected = (m: ViewportServerMessage) => m.type === "source" && m.connected;
const disconnected = (m: ViewportServerMessage) => m.type === "source" && !m.connected;
const isControl = (you: string, phase: string) => (m: ViewportServerMessage) =>
  m.type === "control" && m.you === you && m.phase === phase;
const FRAME = {
  type: "frame",
  seq: 1,
  data: "anBlZw==",
  metadata: { deviceWidth: 1280, deviceHeight: 720 },
};

/** Takes over as the viewer and waits until it drives. */
async function drive(v: Viewer) {
  v.send({ type: "take_over" });
  await v.until(isControl("driver", "driving"));
}

describe("before the upgrade", () => {
  test("no session gets 401", async () => {
    const a = await agentWithViewport();
    await expect(open(a.ref, { origin: TEST_ORIGIN })).rejects.toThrow("status 401");
    expect(a.fake.clients()).toBe(0);
  });

  test("an untrusted Origin gets 403", async () => {
    const a = await agentWithViewport();
    await expect(open(a.ref, { cookie: or.cookie, origin: "http://evil.example" })).rejects.toThrow(
      "status 403",
    );
    expect(a.fake.clients()).toBe(0);
  });

  test("an agent token is refused", async () => {
    const a = await agentWithViewport();
    const { token } = t.app.agentTokens.mint(a.id);
    await expect(open(a.ref, { authorization: `Bearer ${token}` })).rejects.toThrow("status 401");
    await expect(
      open(a.ref, { authorization: `Bearer ${token}`, origin: TEST_ORIGIN }),
    ).rejects.toThrow("status 401");
    expect(a.fake.clients()).toBe(0);
  });

  test("an unknown agent or one with no viewport, a terminated or an archived one gets the same 404", async () => {
    const none = await t.seedAgent({ handle: "no-viewport" });
    const ended = await agentWithViewport();
    await t.db
      .update(schema.agents)
      .set({ kind: "ephemeral", terminatedAt: new Date() })
      .where(eq(schema.agents.id, ended.id));
    const archived = await agentWithViewport();
    await t.db
      .update(schema.agents)
      .set({ archivedAt: new Date() })
      .where(eq(schema.agents.id, archived.id));
    const errors = await Promise.all(
      [UNKNOWN_REF, none.ref, ended.ref, archived.ref, or.user.ref].map((ref) =>
        open(ref).catch((e: Error & { body: string }) => e),
      ),
    );
    for (const e of errors) expect(e).toMatchObject({ message: "status 404" });
    const bodies = new Set(errors.map((e) => (e as { body: string }).body));
    expect(bodies.size).toBe(1);
    expect(ended.fake.clients()).toBe(0);
    expect(archived.fake.clients()).toBe(0);
  });

  test("a maxFps outside 1-30 gets 400; the default is 10", async () => {
    const a = await agentWithViewport();
    await expect(open(a.ref, asOr(), "?maxFps=31")).rejects.toThrow("status 400");
    await expect(open(a.ref, asOr(), "?maxFps=x")).rejects.toThrow("status 400");
    const v = await open(a.ref);
    await v.until(connected);
    const w = await open(a.ref, asOr(), "?maxFps=5");
    await w.until(connected);
    expect(a.fake.urls).toEqual(["/?pacing=ack&maxFps=10", "/?pacing=ack&maxFps=5"]);
    expect(a.fake.upgradeHeaders.every((h) => h.origin === undefined)).toBe(true);
    v.ws.close();
    w.ws.close();
  });
});

describe("the relay", () => {
  test("frames and page info reach the viewer; console never does", async () => {
    const a = await agentWithViewport();
    const v = await open(a.ref);
    await v.until(connected);
    a.fake.send({ type: "console", level: "log", text: "console-secret" });
    a.fake.send({ type: "command", action: "type", text: "command-secret" });
    a.fake.send(FRAME);
    a.fake.send({
      type: "tabs",
      tabs: [
        { url: "https://a.example/", title: "A", active: false },
        { url: "https://b.example/login", title: "Sign in", active: true },
      ],
    });
    await v.until((m) => m.type === "page");
    expect(v.msgs).toContainEqual({
      type: "frame",
      seq: 1,
      jpeg: "anBlZw==",
      width: 1280,
      height: 720,
    });
    expect(v.msgs).toContainEqual({
      type: "page",
      url: "https://b.example/login",
      title: "Sign in",
    });
    const wire = JSON.stringify(v.msgs);
    expect(wire).not.toContain("console-secret");
    expect(wire).not.toContain("command-secret");
    expect(wire).not.toContain(String(a.fake.port));
    expect(new Set(v.msgs.map((m) => m.type))).toEqual(
      new Set(["control", "source", "frame", "page"]),
    );
    v.ws.close();
  });

  test("a new viewer gets the browser's last page as soon as its socket opens", async () => {
    const a = await agentWithViewport();
    const first = await open(a.ref);
    await first.until(connected);
    a.fake.send({
      type: "tabs",
      tabs: [{ url: "https://b.example/login", title: "Sign in", active: true }],
    });
    await first.until((m) => m.type === "page");
    // The stream reports the page only when it changes: the second viewer hears it from the relay.
    const second = await open(a.ref, { cookie: ada.cookie, origin: TEST_ORIGIN });
    expect(await second.until((m) => m.type === "page")).toEqual({
      type: "page",
      url: "https://b.example/login",
      title: "Sign in",
    });
    first.ws.close();
    second.ws.close();
  });

  test("after the port is re-registered a new viewer never gets the old browser's page", async () => {
    const a = await agentWithViewport();
    const v = await open(a.ref);
    await v.until(connected);
    a.fake.send({
      type: "tabs",
      tabs: [{ url: "https://old.example/", title: "Old", active: true }],
    });
    await v.until((m) => m.type === "page");
    const next = await fake();
    await store.upsert(a.id, { kind: "agent-browser", port: next.port });
    await (await runtimeOf(t.app, a.handle))?.viewportChanged({ kind: "agent-browser" });
    await expect.poll(() => next.clients()).toBe(1);
    const w = await open(a.ref, { cookie: ada.cookie, origin: TEST_ORIGIN });
    await w.until(connected);
    expect(w.msgs.some((m) => m.type === "page")).toBe(false);
    v.ws.close();
    w.ws.close();
  });

  test("a port re-registered while nobody watches leaves no page for the next viewer", async () => {
    const a = await agentWithViewport();
    const v = await open(a.ref);
    await v.until(connected);
    a.fake.send({
      type: "tabs",
      tabs: [{ url: "https://old.example/", title: "Old", active: true }],
    });
    await v.until((m) => m.type === "page");
    v.ws.close();
    await expect.poll(() => a.fake.clients()).toBe(0);
    const next = await fake();
    await store.upsert(a.id, { kind: "agent-browser", port: next.port });
    await (await runtimeOf(t.app, a.handle))?.viewportChanged({ kind: "agent-browser" });
    const w = await open(a.ref, { cookie: ada.cookie, origin: TEST_ORIGIN });
    await w.until(connected);
    await new Promise((r) => setTimeout(r, 200));
    expect(w.msgs.some((m) => m.type === "page")).toBe(false);
    w.ws.close();
  });

  test("when the last viewer leaves, the next viewer gets no page", async () => {
    const a = await agentWithViewport();
    const v = await open(a.ref);
    await v.until(connected);
    a.fake.send({
      type: "tabs",
      tabs: [{ url: "https://then.example/", title: "Then", active: true }],
    });
    await v.until((m) => m.type === "page");
    v.ws.close();
    await expect.poll(() => a.fake.clients()).toBe(0);
    const w = await open(a.ref, { cookie: ada.cookie, origin: TEST_ORIGIN });
    await w.until(connected);
    await new Promise((r) => setTimeout(r, 200));
    expect(w.msgs.some((m) => m.type === "page")).toBe(false);
    w.ws.close();
  });

  test("a closed upstream drops the page: a new viewer never gets it", async () => {
    const a = await agentWithViewport();
    const v = await open(a.ref);
    await v.until(connected);
    a.fake.send({
      type: "tabs",
      tabs: [{ url: "https://gone.example/", title: "Gone", active: true }],
    });
    await v.until((m) => m.type === "page");
    // Over 8 MiB: the relay closes this upstream; the viewer stays open without one.
    a.fake.send({ ...FRAME, data: "A".repeat(8 * 1024 * 1024) });
    await v.until(disconnected);
    await expect.poll(() => a.fake.clients()).toBe(0);
    const w = await open(a.ref, { cookie: ada.cookie, origin: TEST_ORIGIN });
    await w.until(connected);
    await new Promise((r) => setTimeout(r, 200));
    expect(w.msgs.some((m) => m.type === "page")).toBe(false);
    v.ws.close();
    w.ws.close();
  });

  test("an archived and unarchived agent's next viewer gets no page from before", async () => {
    const a = await agentWithViewport();
    const v = await open(a.ref);
    await v.until(connected);
    a.fake.send({
      type: "tabs",
      tabs: [{ url: "https://before.example/", title: "Before", active: true }],
    });
    await v.until((m) => m.type === "page");
    await t.app.agents.archive(a.ref, orActor());
    await v.closed;
    await t.app.agents.unarchive(a.ref, orActor());
    await store.upsert(a.id, { kind: "agent-browser", port: a.fake.port });
    const w = await open(a.ref);
    await w.until(connected);
    await new Promise((r) => setTimeout(r, 200));
    expect(w.msgs.some((m) => m.type === "page")).toBe(false);
    w.ws.close();
  });

  test("the last page waits for the access re-check: an archive during the upgrade sends none", async () => {
    const a = await agentWithViewport();
    const v = await open(a.ref);
    await v.until(connected);
    a.fake.send({
      type: "tabs",
      tabs: [{ url: "https://secret.example/", title: "Secret", active: true }],
    });
    await v.until((m) => m.type === "page");
    // The archive commits while the new viewer's upgrade runs; the viewer it closes keeps v's upstream, and so the
    // page, alive until v's own close lands.
    duringNextLoad(a.id, async () => {
      await t.db
        .update(schema.agents)
        .set({ archivedAt: new Date() })
        .where(eq(schema.agents.id, a.id));
    });
    const w = await open(a.ref, { cookie: ada.cookie, origin: TEST_ORIGIN });
    expect(await w.closed).toBe(1000);
    expect(w.msgs.some((m) => m.type === "page")).toBe(false);
    v.ws.close();
  });

  test("the viewer's ack and config go upstream", async () => {
    const a = await agentWithViewport();
    const v = await open(a.ref);
    await v.until(connected);
    v.send({ type: "ack", seq: 7 });
    v.send({ type: "config", maxFps: 4 });
    await expect
      .poll(() => a.fake.received)
      .toEqual([
        { type: "ack", seq: 7 },
        { type: "config", maxFps: 4 },
      ]);
    v.ws.close();
  });

  test("a bad client message gets bad_message and the socket stays open", async () => {
    const a = await agentWithViewport();
    const v = await open(a.ref);
    await v.until(connected);
    v.send("not json");
    v.send({ type: "key", event: "down", key: "a", extra: true });
    v.send({ type: "nope" });
    await expect
      .poll(() => v.msgs.filter((m) => m.type === "error" && m.code === "bad_message").length)
      .toBe(3);
    v.send({ type: "ack", seq: 1 });
    await expect.poll(() => a.fake.received).toEqual([{ type: "ack", seq: 1 }]);
    expect(v.ws.readyState).toBe(WebSocket.OPEN);
    v.ws.close();
  });

  test("a client frame over 64 KiB closes the socket", async () => {
    const a = await agentWithViewport();
    const v = await open(a.ref);
    await v.until(connected);
    v.send({ type: "ack", seq: 1, pad: "x".repeat(64 * 1024) });
    expect(await v.closed).toBe(1009);
    await expect.poll(() => a.fake.clients()).toBe(0);
  });

  test("the driver's key reaches the fake stream as input_keyboard", async () => {
    const a = await agentWithViewport();
    const v = await open(a.ref);
    await v.until(connected);
    await drive(v);
    v.send({ type: "key", event: "down", key: "a", code: "KeyA", text: "a" });
    v.send({ type: "mouse", event: "press", x: 10, y: 20, button: "left", clicks: 1 });
    await expect
      .poll(() => a.fake.received)
      .toEqual([
        { type: "input_keyboard", eventType: "keyDown", key: "a", code: "KeyA", text: "a" },
        {
          type: "input_mouse",
          eventType: "mousePressed",
          x: 10,
          y: 20,
          button: "left",
          clickCount: 1,
        },
      ]);
    v.send({ type: "hand_back" });
    await v.until((m) => m.type === "handed_back");
    v.ws.close();
  });

  test("a viewer's key never reaches the fake stream", async () => {
    const a = await agentWithViewport();
    const driver = await open(a.ref);
    const viewer = await open(a.ref, { cookie: ada.cookie, origin: TEST_ORIGIN });
    await driver.until(connected);
    await viewer.until(connected);
    await drive(driver);
    viewer.send({ type: "key", event: "down", key: "v", text: "v" });
    await viewer.until((m) => m.type === "error" && m.code === "not_driver");
    // The driver's key after it, on its own upstream: the viewer's had its chance to arrive first.
    driver.send({ type: "key", event: "down", key: "d", text: "d" });
    await expect.poll(() => a.fake.received.length).toBe(1);
    expect(a.fake.received).toEqual([
      { type: "input_keyboard", eventType: "keyDown", key: "d", text: "d" },
    ]);
    driver.send({ type: "hand_back" });
    await driver.until((m) => m.type === "handed_back");
    driver.ws.close();
    viewer.ws.close();
  });

  test("typed text appears in no session_event and no log line", async () => {
    const a = await agentWithViewport();
    const v = await open(a.ref);
    await v.until(connected);
    await drive(v);
    v.send({ type: "key", event: "down", key: "S3cret!", text: "S3cret!" });
    v.send({ type: "key", event: "down", key: "S3cret!", text: "S3cret!", bogus: "S3cret!" });
    await expect.poll(() => a.fake.received.length).toBe(1);
    expect(JSON.stringify(a.fake.received)).toContain("S3cret!");
    await v.until((m) => m.type === "error" && m.code === "bad_message");
    v.send({ type: "hand_back", note: "N0te-sentinel" });
    await v.until((m) => m.type === "handed_back");
    v.ws.close();
    await expect.poll(() => a.fake.clients()).toBe(0);
    const events = await t.app.store.after(a.id, 0, 1000);
    expect(events.map((e) => e.event.type)).toContain("viewport_takeover");
    expect(JSON.stringify(events)).not.toContain("S3cret!");
    // The note is for the agent: the hand-back event and the agent's factory notice carry it, nothing else does.
    const withNote = events
      .filter((e) => JSON.stringify(e).includes("N0te-sentinel"))
      .map((e) => e.event);
    expect(withNote).toContainEqual(
      expect.objectContaining({ type: "viewport_handback", note: "N0te-sentinel" }),
    );
    for (const e of withNote)
      if (e.type !== "viewport_handback")
        expect(e).toMatchObject({ type: "message_in", messages: [{ from: "@factory" }] });
    expect(lines.length).toBeGreaterThan(0);
    expect(lines.join("\n")).not.toContain("S3cret!");
    expect(lines.join("\n")).not.toContain("N0te-sentinel");
  });

  test("two viewers each get frames", async () => {
    const a = await agentWithViewport();
    const v1 = await open(a.ref);
    const v2 = await open(a.ref, { cookie: ada.cookie, origin: TEST_ORIGIN });
    await v1.until(connected);
    await v2.until(connected);
    expect(a.fake.clients()).toBe(2);
    a.fake.send(FRAME);
    await v1.until((m) => m.type === "frame");
    await v2.until((m) => m.type === "frame");
    v1.ws.close();
    v2.ws.close();
  });

  test("an agent's viewers share one bus listener, dropped with the last; none is added per socket", async () => {
    const a = await agentWithViewport();
    const all = t.app.bus.listenerCount();
    const v = await open(a.ref);
    const w = await open(a.ref, { cookie: ada.cookie, origin: TEST_ORIGIN });
    await v.until(connected);
    await w.until(connected);
    expect(a.fake.clients()).toBe(2);
    expect(t.app.bus.listenerCount(a.id)).toBe(1);
    expect(t.app.bus.listenerCount()).toBe(all);
    v.ws.close();
    await expect.poll(() => a.fake.clients()).toBe(1);
    expect(t.app.bus.listenerCount(a.id)).toBe(1);
    w.ws.close();
    await expect.poll(() => a.fake.clients()).toBe(0);
    await expect.poll(() => t.app.bus.listenerCount(a.id)).toBe(0);
    expect(t.app.bus.listenerCount()).toBe(all);
  });

  test("a pong reaches the sessions' liveness check", async () => {
    const pong = vi.spyOn(ViewportSessions.prototype, "pong");
    try {
      const a = await agentWithViewport();
      const v = await open(a.ref);
      await v.until(connected);
      v.ws.pong();
      await expect.poll(() => pong.mock.calls.some(([id]) => id === a.id)).toBe(true);
      v.ws.close();
    } finally {
      pong.mockRestore();
    }
  });

  test("a viewer closed while its upstream is still opening never connects it", async () => {
    const a = await agentWithViewport();
    await runtimeOf(t.app, a.handle); // loaded now, so the gate below holds only the route's open
    const runtimeOfRecord = t.app.configStore.runtimeOf.bind(t.app.configStore);
    let release = () => {};
    const gate = new Promise<void>((r) => {
      release = r;
    });
    let held = false;
    const spy = vi.spyOn(t.app.configStore, "runtimeOf").mockImplementation(async (ref) => {
      if (ref === a.ref && !held) {
        held = true;
        await gate;
      }
      return runtimeOfRecord(ref);
    });
    try {
      const v = await open(a.ref);
      await expect.poll(() => held).toBe(true);
      v.ws.close();
      await v.closed;
      await expect.poll(() => t.app.bus.listenerCount(a.id)).toBe(0);
      release();
      await new Promise((r) => setTimeout(r, 300));
      expect(a.fake.clients()).toBe(0);
      expect(a.fake.urls).toEqual([]);
    } finally {
      spy.mockRestore();
    }
  });
});

describe("the upstream", () => {
  test("an upstream message over 8 MiB closes the upstream and the viewer is told the source is gone", async () => {
    const a = await agentWithViewport();
    const v = await open(a.ref);
    await v.until(connected);
    a.fake.send({ ...FRAME, data: "A".repeat(8 * 1024 * 1024) });
    await v.until(disconnected);
    await expect.poll(() => a.fake.clients()).toBe(0);
    expect(v.msgs.some((m) => m.type === "frame")).toBe(false);
    expect(v.ws.readyState).toBe(WebSocket.OPEN);
    v.ws.close();
  });

  test("D11: a local agent's viewport on a port another live local agent holds is unreachable and never connects", async () => {
    const holder = await agentWithViewport();
    seq += 1;
    const other = await t.seedAgent({ handle: `borrower-${seq}` });
    await store.upsert(other.id, { kind: "agent-browser", port: holder.fake.port });
    const v = await open(other.ref);
    expect(await v.until(disconnected)).toEqual({
      type: "source",
      connected: false,
      reason: "unreachable",
    });
    expect(holder.fake.clients()).toBe(0);
    expect(holder.fake.urls).toEqual([]);
    v.ws.close();
  });

  test("re-registering the port reconnects viewers to the new one", async () => {
    const a = await agentWithViewport();
    const v = await open(a.ref);
    await v.until(connected);
    const next = await fake();
    await store.upsert(a.id, { kind: "agent-browser", port: next.port });
    await (await runtimeOf(t.app, a.handle))?.viewportChanged({ kind: "agent-browser" });
    await expect.poll(() => next.clients()).toBe(1);
    await expect.poll(() => a.fake.clients()).toBe(0);
    next.send(FRAME);
    await v.until((m) => m.type === "frame");
    v.send({ type: "ack", seq: 1 });
    await expect.poll(() => next.received).toEqual([{ type: "ack", seq: 1 }]);
    expect(a.fake.received).toEqual([]);
    expect(JSON.stringify(v.msgs)).not.toContain(String(next.port));
    v.ws.close();
    await expect.poll(() => next.clients()).toBe(0);
  });

  test("no status within the timeout sends source disconnected, closes the upstream and keeps the viewer", async () => {
    const a = await agentWithViewport({ status: false });
    const v = await open(a.ref);
    await expect.poll(() => a.fake.clients()).toBe(1);
    await v.until(disconnected);
    expect(v.msgs.filter((m) => m.type === "source")).toEqual([
      { type: "source", connected: false, reason: "unreachable" },
    ]);
    await expect.poll(() => a.fake.clients()).toBe(0);
    expect(v.ws.readyState).toBe(WebSocket.OPEN);
    v.ws.close();
  });

  test("an upstream close sends source disconnected and keeps the viewer", async () => {
    const a = await agentWithViewport();
    const v = await open(a.ref);
    await v.until(connected);
    await a.fake.close();
    expect(await v.until(disconnected)).toEqual({
      type: "source",
      connected: false,
      reason: "stopped",
    });
    expect(v.ws.readyState).toBe(WebSocket.OPEN);
    v.ws.close();
  });

  test("an unreachable port sends source disconnected", async () => {
    const a = await agentWithViewport();
    await a.fake.close();
    const v = await open(a.ref);
    expect(await v.until(disconnected)).toEqual({
      type: "source",
      connected: false,
      reason: "unreachable",
    });
    expect(v.ws.readyState).toBe(WebSocket.OPEN);
    v.ws.close();
  });

  test("archiving the agent closes its viewers when nobody drives", async () => {
    const a = await agentWithViewport();
    const v = await open(a.ref);
    await v.until(connected);
    const rt = await runtimeOf(t.app, a.handle);
    rt?.markArchived("@or");
    await rt?.stop({ graceMs: 0, termWaitMs: 0 });
    await v.closed;
    await expect.poll(() => a.fake.clients()).toBe(0);
  });
});

/** A fresh Docker agent with its viewport on a fresh fake stream, and its container in the fake daemon. */
async function dockerAgentWithViewport(o: { running: boolean }) {
  seq += 1;
  const row = await t.seedAgent({ handle: `box-${seq}`, yaml: { runtime: "docker" } });
  const f = await fake();
  await store.upsert(row.id, { kind: "agent-browser", port: f.port });
  const name = containerName(row.ref);
  const id = `c-box-${seq}`;
  docker.containers.set(name, {
    id,
    name,
    running: o.running,
    labels: { [LABEL_AGENT_ID]: row.id },
    opts: {},
  });
  return { id: row.id, ref: row.ref, handle: row.handle, fake: f, containerId: id };
}
/** The fake daemon's calls about one container since `from`. */
const dockerCalls = (containerId: string, from = 0) =>
  docker.calls.slice(from).filter((c) => c.args[0] === containerId);

describe("a Docker agent", () => {
  test("a viewer streams through the exec bridge, one exec per viewer, and the port never reaches it", async () => {
    const a = await dockerAgentWithViewport({ running: true });
    const v = await open(a.ref);
    const w = await open(a.ref, { cookie: ada.cookie, origin: TEST_ORIGIN });
    await v.until(connected);
    await w.until(connected);
    const execs = dockerCalls(a.containerId).filter((c) => c.op === "execStream");
    expect(execs).toHaveLength(2);
    for (const e of execs)
      expect((e.args[1] as { cmd: string[]; user: string }).cmd.slice(3)).toEqual([
        String(a.fake.port),
      ]);
    a.fake.send(FRAME);
    await v.until((m) => m.type === "frame");
    v.send({ type: "ack", seq: 1 });
    await expect.poll(() => a.fake.received).toEqual([{ type: "ack", seq: 1 }]);
    expect(JSON.stringify([...v.msgs, ...w.msgs])).not.toContain(String(a.fake.port));
    v.ws.close();
    w.ws.close();
    await expect.poll(() => docker.live(a.containerId)).toHaveLength(0);
    await expect.poll(() => a.fake.clients()).toBe(0);
  });

  test("a hibernated agent gives source disconnected hibernated and watching starts nothing", async () => {
    const a = await dockerAgentWithViewport({ running: false });
    const from = docker.calls.length;
    const v = await open(a.ref);
    await v.until(disconnected);
    expect(v.msgs.filter((m) => m.type === "source")).toEqual([
      { type: "source", connected: false, reason: "hibernated" },
    ]);
    const ops = docker.calls.slice(from).map((c) => c.op);
    expect(ops).not.toContain("start");
    expect(ops).not.toContain("create");
    expect(ops).not.toContain("execStream");
    expect([...docker.containers.values()].find((c) => c.id === a.containerId)?.running).toBe(
      false,
    );
    expect(v.ws.readyState).toBe(WebSocket.OPEN);
    v.ws.close();
  });

  test("the container stopping mid-stream gives source disconnected hibernated, and the viewer stays", async () => {
    const a = await dockerAgentWithViewport({ running: true });
    const v = await open(a.ref);
    await v.until(connected);
    await docker.stop(a.containerId, 0);
    expect(await v.until(disconnected)).toEqual({
      type: "source",
      connected: false,
      reason: "hibernated",
    });
    await expect.poll(() => a.fake.clients()).toBe(0);
    expect(v.ws.readyState).toBe(WebSocket.OPEN);
    v.ws.close();
  });

  test("a container under its name with another agent's id label when the stream ends is unreachable, as an open says", async () => {
    const a = await dockerAgentWithViewport({ running: true });
    const v = await open(a.ref);
    await v.until(connected);
    const c = docker.containers.get(containerName(a.ref));
    if (!c) throw new Error("no container");
    // Someone else's container now holds the name (the exec already running is unaffected), and it stops.
    c.labels = { [LABEL_AGENT_ID]: "someone-else" };
    await docker.stop(a.containerId, 0);
    expect(await v.until(disconnected)).toEqual({
      type: "source",
      connected: false,
      reason: "unreachable",
    });
    expect(v.ws.readyState).toBe(WebSocket.OPEN);
    v.ws.close();
  });

  test("the browser going away while the container keeps running is still stopped", async () => {
    const a = await dockerAgentWithViewport({ running: true });
    const v = await open(a.ref);
    await v.until(connected);
    await a.fake.close();
    expect(await v.until(disconnected)).toEqual({
      type: "source",
      connected: false,
      reason: "stopped",
    });
    v.ws.close();
  });

  test("a failing exec gives source disconnected unreachable and logs no port", async () => {
    const a = await dockerAgentWithViewport({ running: true });
    docker.execError = new Error(`exec failed on ${a.fake.port}`);
    try {
      const v = await open(a.ref);
      expect(await v.until(disconnected)).toEqual({
        type: "source",
        connected: false,
        reason: "unreachable",
      });
      v.ws.close();
    } finally {
      docker.execError = undefined;
    }
    expect(lines.join("\n")).not.toContain(String(a.fake.port));
  });
});

/** A running Docker agent whose stream server keeps a socket half-open after the client's FIN (`startHalfOpenStream`). */
async function dockerAgentHalfOpen(o: { status?: boolean } = {}) {
  seq += 1;
  const row = await t.seedAgent({ handle: `half-${seq}`, yaml: { runtime: "docker" } });
  const server = await startHalfOpenStream(o);
  halfOpens.push(server);
  await store.upsert(row.id, { kind: "agent-browser", port: server.port });
  const name = containerName(row.ref);
  const id = `c-half-${seq}`;
  docker.containers.set(name, {
    id,
    name,
    running: true,
    labels: { [LABEL_AGENT_ID]: row.id },
    opts: {},
  });
  return { id: row.id, ref: row.ref, handle: row.handle, server, containerId: id };
}

describe("a Docker agent's bridge ends with its upstream, even when the stream server ignores a FIN", () => {
  test("the viewer closing", async () => {
    const a = await dockerAgentHalfOpen();
    const v = await open(a.ref);
    await v.until(connected);
    expect(docker.live(a.containerId)).toHaveLength(1);
    v.ws.close();
    await expect.poll(() => docker.live(a.containerId), { timeout: 5000 }).toHaveLength(0);
    expect(a.server.clients()).toBe(0);
  });

  test("the status timeout", async () => {
    const a = await dockerAgentHalfOpen({ status: false });
    const v = await open(a.ref);
    await expect.poll(() => a.server.clients()).toBe(1);
    expect(await v.until(disconnected)).toMatchObject({ reason: "unreachable" });
    await expect.poll(() => docker.live(a.containerId), { timeout: 5000 }).toHaveLength(0);
    expect(v.ws.readyState).toBe(WebSocket.OPEN);
    v.ws.close();
  });

  test("a reconnect (a re-registration, or Retry)", async () => {
    const a = await dockerAgentHalfOpen();
    const v = await open(a.ref);
    await v.until(connected);
    await (await runtimeOf(t.app, a.handle))?.viewportChanged({ kind: "agent-browser" });
    await expect.poll(() => v.msgs.filter(connected).length, { timeout: 5000 }).toBe(2);
    await expect.poll(() => docker.live(a.containerId), { timeout: 5000 }).toHaveLength(1);
    await expect.poll(() => a.server.clients()).toBe(1);
    v.ws.close();
    await expect.poll(() => docker.live(a.containerId), { timeout: 5000 }).toHaveLength(0);
  });

  test("the viewer leaving while its exec is being created", async () => {
    const a = await dockerAgentHalfOpen();
    let release = () => {};
    const gate = new Promise<void>((r) => {
      release = r;
    });
    const execStream = docker.execStream.bind(docker);
    const spy = vi.spyOn(docker, "execStream").mockImplementation(async (...args) => {
      spy.mockRestore();
      const exec = await execStream(...args);
      await gate;
      return exec;
    });
    const v = await open(a.ref);
    await expect.poll(() => docker.live(a.containerId)).toHaveLength(1);
    v.ws.close();
    await v.closed;
    release();
    await expect.poll(() => docker.live(a.containerId), { timeout: 5000 }).toHaveLength(0);
    expect(a.server.clients()).toBe(0);
  });
});

describe("the end of access", () => {
  test("disabling the user closes their viewer", async () => {
    const cy = await signUp(t.app, { handle: "cy", name: "Cy" });
    const a = await agentWithViewport();
    const v = await open(a.ref, { cookie: cy.cookie, origin: TEST_ORIGIN });
    await v.until(connected);
    await t.app.userAdmin.disable(or.user.id, cy.user.id);
    expect(await v.closed).toBe(1008);
    await expect.poll(() => a.fake.clients()).toBe(0);
  });

  test("a disable that commits during the upgrade still closes the viewer", async () => {
    const dee = await signUp(t.app, { handle: "dee", name: "Dee" });
    const a = await agentWithViewport();
    duringNextLoad(a.id, () => t.app.userAdmin.disable(or.user.id, dee.user.id));
    const v = await open(a.ref, { cookie: dee.cookie, origin: TEST_ORIGIN });
    expect(await v.closed).toBe(1008);
    await expect.poll(() => a.fake.clients()).toBe(0);
  });

  test("archiving an agent whose runtime wasn't loaded closes its viewer and clears the viewport", async () => {
    const a = await agentWithViewport();
    expect(await t.app.runtimes.get(a.id)).toBeUndefined();
    const v = await open(a.ref);
    await v.until(connected);
    await t.app.agents.archive(a.ref, orActor());
    expect(await v.closed).toBe(1000);
    await expect.poll(() => a.fake.clients()).toBe(0);
    expect(await store.get(a.id)).toBeNull();
  });

  test("archiving another agent leaves this viewer open", async () => {
    const a = await agentWithViewport();
    const b = await agentWithViewport();
    const va = await open(a.ref);
    const vb = await open(b.ref);
    await va.until(connected);
    await vb.until(connected);
    await t.app.agents.archive(b.ref, orActor());
    await vb.closed;
    va.send({ type: "ack", seq: 3 });
    await expect.poll(() => a.fake.received).toEqual([{ type: "ack", seq: 3 }]);
    expect(va.ws.readyState).toBe(WebSocket.OPEN);
    va.ws.close();
  });

  test("an archive that commits during the upgrade still closes the viewer", async () => {
    const a = await agentWithViewport();
    duringNextLoad(a.id, () => t.app.agents.archive(a.ref, orActor()));
    const v = await open(a.ref);
    expect(await v.closed).toBe(1000);
    await expect.poll(() => a.fake.clients()).toBe(0);
  });

  test("terminating the agent closes its viewers", async () => {
    const a = await agentWithViewport();
    await t.db.update(schema.agents).set({ kind: "ephemeral" }).where(eq(schema.agents.id, a.id));
    const v = await open(a.ref);
    await v.until(connected);
    await t.app.terminator.terminate(a.id, null);
    expect(await v.closed).toBe(1000);
    await expect.poll(() => a.fake.clients()).toBe(0);
  });
});
