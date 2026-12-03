import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { FakeDriver } from "../../agents/testing/fake-driver.ts";
import { makeTestApp, runtimeOf, signUp } from "../../test/helpers.ts";
import { callTool, mcpCall } from "../testing/mcp-client.ts";

// Viewport spec §3.3: register_viewport(kind, port), for every agent.
let h: Awaited<ReturnType<typeof makeTestApp>>;
let url: string;
let cookie: string;
const ids: Record<string, string> = {};
const tok: Record<string, string> = {};

beforeEach(async () => {
  h = await makeTestApp({ harnesses: { claude: { driver: new FakeDriver() } } });
  url = `http://127.0.0.1:${h.app.agentListener.port}`;
  cookie = (await signUp(h.app, { handle: "or" })).cookie;
  for (const [handle, yaml] of [
    ["a", undefined],
    ["b", undefined],
    ["box", { runtime: "docker" }],
  ] as const) {
    ids[handle] = (await h.seedAgent({ handle, ...(yaml ? { yaml } : {}) })).id;
    tok[handle] = h.app.agentTokens.mint(ids[handle] as string).token;
  }
});
afterEach(() => h.close());

const register = async (who: string, port: unknown) => {
  const r = await callTool(url, tok[who] as string, "register_viewport", {
    kind: "agent-browser",
    port,
  });
  return { err: r.isError === true, text: r.content[0]?.text ?? "" };
};
const columns = async (who: string) =>
  (
    await h.sql<
      { kind: string | null; port: number | null; at: Date | null }[]
    >`select viewport_kind as kind, viewport_port as port, viewport_registered_at as at from agents where id = ${ids[who] as string}`
  )[0];
const events = async (who: string) =>
  h.sql<{ payload: Record<string, unknown> }[]>`
    select payload from session_events where agent_id = ${ids[who] as string} and type = 'viewport_registered' order by seq`;

test("register_viewport stores the port and records viewport_registered with the kind only", async () => {
  const published: unknown[] = [];
  const off = h.app.bus.subscribe(ids.a as string, (m) => {
    if (m.type === "session_event" && m.event.event.type === "viewport_registered")
      published.push(m.event.event);
  });
  expect(await register("a", 35031)).toEqual({
    err: false,
    text: "Registered: people can now watch your browser on your page.",
  });
  off();
  expect(await columns("a")).toMatchObject({ kind: "agent-browser", port: 35031 });
  expect((await columns("a"))?.at).toBeTruthy();
  // The port stays in the store: neither the stored nor the published event carries it.
  expect((await events("a")).map((e) => e.payload)).toEqual([{ kind: "agent-browser" }]);
  expect(published).toEqual([{ type: "viewport_registered", kind: "agent-browser" }]);
});

test("a second register replaces the first", async () => {
  await register("a", 35031);
  await register("a", 35032);
  expect(await columns("a")).toMatchObject({ port: 35032 });
  expect(await events("a")).toHaveLength(2);
});

test("register_viewport is refused while a person has the browser, and nothing changes", async () => {
  await register("a", 35031);
  const rt = await runtimeOf(h.app, "a");
  await rt?.beginTakeover({ by: "<@orref01>", name: "Or" });
  expect(rt?.takenOver()).toBe(true);
  expect(await register("a", 35032)).toEqual({
    err: true,
    text: "A person has the browser right now.",
  });
  expect(await columns("a")).toMatchObject({ port: 35031 });
  expect(await events("a")).toHaveLength(1);
});

test("a local agent can't register a port another live local agent holds", async () => {
  await register("a", 35031);
  const before = await columns("a");
  expect(await register("b", 35031)).toMatchObject({ err: true });
  expect(await columns("b")).toMatchObject({ kind: null, port: null });
  expect(await columns("a")).toEqual(before);
  expect(await events("b")).toEqual([]);
});

test("a Docker agent registers its browser like a local one", async () => {
  expect(await register("box", 35031)).toEqual({
    err: false,
    text: "Registered: people can now watch your browser on your page.",
  });
  expect(await columns("box")).toMatchObject({ kind: "agent-browser", port: 35031 });
  expect((await events("box")).map((e) => e.payload)).toEqual([{ kind: "agent-browser" }]);
});

test("a Docker agent's port is its container's own: it is never checked against local agents' ports", async () => {
  await register("a", 35031);
  expect(await register("box", 35031)).toMatchObject({ err: false });
  // Nor does a Docker agent's port keep a local agent from it.
  expect(await register("b", 35032)).toMatchObject({ err: false });
  await register("box", 35032);
  expect(await register("b", 35032)).toMatchObject({ err: false });
  expect(await columns("box")).toMatchObject({ port: 35032 });
  expect(await columns("b")).toMatchObject({ port: 35032 });
});

test("a local agent may take a port whose holder was terminated", async () => {
  await register("a", 35031);
  await h.sql`update agents set kind = 'ephemeral', terminated_at = now() where id = ${ids.a as string}`;
  expect(await register("b", 35031)).toMatchObject({ err: false });
});

test.each([0, 80, 70000, 1.5, "35031"])("port %s is refused", async (port) => {
  const r = await mcpCall(url, tok.a as string, "tools/call", {
    name: "register_viewport",
    arguments: { kind: "agent-browser", port },
  });
  expect(r.json.error ?? r.json.result?.isError).toBeTruthy();
  expect(await columns("a")).toMatchObject({ kind: null, port: null });
});

test("archiving an agent clears its viewport", async () => {
  await register("a", 35031);
  const r = await h.app.inject({
    method: "POST",
    url: `/api/agents/${h.seededRef("a")}/archive`,
    headers: { cookie },
  });
  expect(r.statusCode).toBe(200);
  expect(await columns("a")).toMatchObject({ kind: null, port: null, at: null });
});

test("terminating an agent clears its viewport", async () => {
  await h.sql`update agents set kind = 'ephemeral', reports_to = ${ids.a as string} where id = ${ids.b as string}`;
  await register("b", 35033);
  await h.app.terminator.terminate(ids.b as string, null);
  await vi.waitFor(async () =>
    expect(await columns("b")).toMatchObject({ kind: null, port: null }),
  );
});
