import type { AddressInfo } from "node:net";
import { schema } from "@open-factory/db";
import type { ViewportServerMessage } from "@open-factory/shared";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import WebSocket from "ws";
import { makeTestApp, runtimeOf, signUp, TEST_ORIGIN } from "../test/helpers.ts";
import { UNKNOWN_REF } from "../test/principals.ts";
import { ViewportStore } from "./store.ts";
import { type FakeStream, startFakeStream } from "./testing/fake-stream.ts";

const STATUS_TIMEOUT_MS = 1000;

let t: Awaited<ReturnType<typeof makeTestApp>>;
let base: string;
let or: Awaited<ReturnType<typeof signUp>>;
let ada: Awaited<ReturnType<typeof signUp>>;
let store: ViewportStore;
const lines: string[] = [];
const fakes: FakeStream[] = [];
let seq = 0;

beforeAll(async () => {
  t = await makeTestApp({
    logStream: { write: (s) => void lines.push(s) },
    logLevel: "debug",
    viewportStatusTimeoutMs: STATUS_TIMEOUT_MS,
  });
  or = await signUp(t.app, { handle: "or", name: "Or Levi" });
  ada = await signUp(t.app, { handle: "ada", name: "Ada" });
  store = new ViewportStore(t.db, (ref) => t.app.configStore.runtimeOf(ref));
  await t.app.listen({ port: 0, host: "127.0.0.1" });
  base = `ws://127.0.0.1:${(t.app.server.address() as AddressInfo).port}`;
});
afterAll(async () => {
  for (const f of fakes) await f.close();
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

  test("an unknown agent or one with no viewport or a terminated one gets the same 404", async () => {
    const none = await t.seedAgent({ handle: "no-viewport" });
    const ended = await agentWithViewport();
    await t.db
      .update(schema.agents)
      .set({ kind: "ephemeral", terminatedAt: new Date() })
      .where(eq(schema.agents.id, ended.id));
    const errors = await Promise.all(
      [UNKNOWN_REF, none.ref, ended.ref, or.user.ref].map((ref) =>
        open(ref).catch((e: Error & { body: string }) => e),
      ),
    );
    for (const e of errors) expect(e).toMatchObject({ message: "status 404" });
    const bodies = new Set(errors.map((e) => (e as { body: string }).body));
    expect(bodies.size).toBe(1);
    expect(ended.fake.clients()).toBe(0);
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
    v.send({ type: "hand_back", note: "done" });
    await v.until((m) => m.type === "handed_back");
    v.ws.close();
    await expect.poll(() => a.fake.clients()).toBe(0);
    const events = await t.app.store.after(a.id, 0, 1000);
    expect(events.map((e) => e.event.type)).toContain("viewport_takeover");
    expect(JSON.stringify(events)).not.toContain("S3cret!");
    expect(lines.length).toBeGreaterThan(0);
    expect(lines.join("\n")).not.toContain("S3cret!");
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

  test("closing the viewer closes its upstream", async () => {
    const a = await agentWithViewport();
    const v = await open(a.ref);
    await v.until(connected);
    expect(a.fake.clients()).toBe(1);
    v.ws.close();
    await expect.poll(() => a.fake.clients()).toBe(0);
  });
});

describe("the upstream", () => {
  test("re-registering the port reconnects viewers to the new one", async () => {
    const a = await agentWithViewport();
    const v = await open(a.ref);
    await v.until(connected);
    const next = await fake();
    await store.upsert(a.id, { kind: "agent-browser", port: next.port });
    await (await runtimeOf(t.app, a.handle))?.viewportChanged({
      kind: "agent-browser",
      port: next.port,
    });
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

  test("no status within the timeout sends source disconnected and closes the viewer", async () => {
    const a = await agentWithViewport({ status: false });
    const v = await open(a.ref);
    await expect.poll(() => a.fake.clients()).toBe(1);
    await v.closed;
    expect(v.msgs.filter((m) => m.type === "source")).toEqual([
      { type: "source", connected: false },
    ]);
    await expect.poll(() => a.fake.clients()).toBe(0);
  });

  test("an upstream close sends source disconnected and keeps the viewer", async () => {
    const a = await agentWithViewport();
    const v = await open(a.ref);
    await v.until(connected);
    await a.fake.close();
    await v.until(disconnected);
    expect(v.ws.readyState).toBe(WebSocket.OPEN);
    v.ws.close();
  });

  test("an unreachable port sends source disconnected", async () => {
    const a = await agentWithViewport();
    await a.fake.close();
    const v = await open(a.ref);
    await v.until(disconnected);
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
