import { randomUUID } from "node:crypto";
import { schema } from "@open-factory/db";
import { eq } from "drizzle-orm";
import { afterEach, expect, test, vi } from "vitest";
import type { AgentRuntime } from "../agents/agent-runtime.ts";
import { ev, FakeDriver, type FakeProcess } from "../agents/testing/fake-driver.ts";
import { sendAs } from "../agents/testing/runtime-harness.ts";
import { makeTestApp, signUp } from "../test/helpers.ts";
import { testRef } from "../test/principals.ts";

/**
 * S10 §8.2, AC4: a PATCH of the default warm window or the member-update debounce reaches the loaded runtimes over
 * the assembled app (the `settings.onChange` comparison in app.ts and the `AgentRuntimes.settingsChanged` fan-out).
 */
type T = Awaited<ReturnType<typeof makeTestApp>>;
let t: T | undefined;
afterEach(async () => {
  vi.useRealTimers();
  await t?.close();
  t = undefined;
});

const MIN = 60_000;

async function setup(factorySettings: {
  warmWindowMinutes?: number;
  memberUpdateDebounceSeconds?: number;
}) {
  const driver = new FakeDriver();
  t = await makeTestApp({ harnessDriver: driver, factorySettings });
  const app = t;
  const or = await signUp(app.app, { handle: "or" });
  const lead = await app.seedAgent({ handle: "lead" });
  const dev = await app.seedAgent({ handle: "dev" });
  await app.sql`update agents set reports_to = ${lead.id} where id = ${dev.id}`;
  const loaded = await app.app.runtimes.load(lead.id);
  if (!loaded) throw new Error("no runtime for lead");
  const rt: AgentRuntime = loaded;
  // Only timers and the clock: setImmediate (settled()) and the DB driver keep running for real.
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"], now: Date.now() });
  const tick = async (ms: number) => {
    await vi.advanceTimersByTimeAsync(ms);
    await rt.settled();
  };
  /** Started on session sess-1 and idle: the warm timer is armed when this returns. */
  const idle = async (): Promise<FakeProcess> => {
    await sendAs(app.app.store, rt, { fromUserId: or.user.id, body: "hi", urgent: false });
    await rt.settled();
    const p = driver.starts.filter((s) => s.spec.agentId === lead.id).at(-1);
    if (!p) throw new Error("lead never started");
    p.emit(...ev.fullTurn("sess-1"));
    await rt.settled();
    expect(rt.hibernatable()).toBe(true);
    return p;
  };
  const patch = async (payload: object) => {
    const r = await app.app.inject({
      method: "PATCH",
      url: "/api/settings/factory",
      headers: { cookie: or.cookie },
      payload,
    });
    expect(r.statusCode).toBe(200);
    await tick(0);
  };
  const events = async () => (await app.app.store.after(lead.id, 0, 1000)).map((e) => e.event);
  return { app, rt, lead, dev, tick, idle, patch, events };
}

test("lowering the default warm window over PATCH hibernates an idle agent already past it", async () => {
  const s = await setup({ warmWindowMinutes: 70 });
  const proc = await s.idle();
  await s.tick(2 * MIN);
  expect(proc.stopped).toBe(false);

  await s.patch({ warmWindowMinutes: 1 });

  expect(proc.stopped).toBe(true);
  expect((await s.events()).at(-1)).toMatchObject({ type: "hibernated", reason: "warm_window" });
});

test("a debounce of 0 over PATCH delivers a pending member update at once", async () => {
  const s = await setup({ memberUpdateDebounceSeconds: 30 });
  const proc = await s.idle();
  const row = await s.app.app.store.createOrgRow({
    kind: "member_update",
    toAgentId: s.lead.id,
    fromAgentId: s.dev.id,
    body: "progress",
  });
  await s.rt.receive(row);
  await s.tick(1_000);
  const written = () => proc.sent.flat().some((m) => m.body === "progress");
  expect(written()).toBe(false);

  await s.patch({ memberUpdateDebounceSeconds: 0 });

  expect(written()).toBe(true);
});

test("a changed default credential restarts an idle agent that inherits it onto the new one; an agent that sets its own gets nothing", async () => {
  const driver = new FakeDriver();
  t = await makeTestApp({
    harnessDriver: driver,
    factorySettings: { defaultCredential: "cred-a" },
  });
  const app = t;
  const credId: Record<string, string> = {};
  for (const name of ["cred-a", "cred-b"]) {
    const id = randomUUID();
    credId[name] = id;
    await app.db.insert(schema.credentials).values({
      id,
      name,
      kind: "oauth_token",
      valueEnc: app.app.vault.seal(`token-${name}`, `credentials:${id}`),
    });
  }
  const or = await signUp(app.app, { handle: "or" });
  // `credential: undefined` drops the seeded credential: the agent follows the factory default.
  const lead = await app.seedAgent({ handle: "lead", yaml: { credential: undefined } });
  const fixed = await app.seedAgent({ handle: "fixed", yaml: { credential: "cred-a" } });
  const startedCred = async (id: string) =>
    (
      await app.db
        .select({ c: schema.agents.startedCredentialId })
        .from(schema.agents)
        .where(eq(schema.agents.id, id))
    )[0]?.c;
  const rt = await app.app.runtimes.load(lead.id);
  const rtFixed = await app.app.runtimes.load(fixed.id);
  if (!rt || !rtFixed) throw new Error("no runtime");
  for (const r of [rt, rtFixed]) {
    await sendAs(app.app.store, r, { fromUserId: or.user.id, body: "hi", urgent: false });
    await r.settled();
  }
  for (const id of [lead.id, fixed.id]) {
    const p = driver.starts.filter((s) => s.spec.agentId === id).at(-1);
    if (!p) throw new Error("never started");
    p.emit(...ev.fullTurn("sess-1"));
  }
  await rt.settled();
  await rtFixed.settled();
  expect(await startedCred(lead.id)).toBe(credId["cred-a"]);
  const startsBefore = driver.starts.length;

  // Over HTTP: the route that Settings → Factory saves through.
  const r = await app.app.inject({
    method: "PATCH",
    url: "/api/settings/factory",
    headers: { cookie: or.cookie },
    payload: { defaultCredential: "cred-b" },
  });
  expect(r.statusCode).toBe(200);
  expect(r.json()).toMatchObject({ defaultCredential: "cred-b" });
  await new Promise((r) => setImmediate(r));
  await rt.settled();
  await rtFixed.settled();

  const events = async (id: string) => (await app.app.store.after(id, 0, 1000)).map((e) => e.event);
  expect((await events(lead.id)).filter((e) => e.type === "config_changed")).toEqual([
    {
      type: "config_changed",
      by: `<@${testRef(or.user.id)}>`,
      changes: ["credential: cred-a → cred-b"],
    },
  ]);
  // Idle, so the restart happens at once: it hibernates to apply the change, and its next start runs on the new
  // default.
  expect((await events(lead.id)).at(-1)).toEqual({ type: "hibernated", reason: "apply_changes" });
  await sendAs(app.app.store, rt, { fromUserId: or.user.id, body: "again", urgent: false });
  await rt.settled();
  const leadStarts = driver.starts.slice(startsBefore).filter((s) => s.spec.agentId === lead.id);
  expect(leadStarts).toHaveLength(1);
  expect(await startedCred(lead.id)).toBe(credId["cred-b"]);
  expect((await events(fixed.id)).some((e) => e.type === "config_changed")).toBe(false);
  expect(driver.starts.slice(startsBefore).some((s) => s.spec.agentId === fixed.id)).toBe(false);
  expect(await startedCred(fixed.id)).toBe(credId["cred-a"]);
});
