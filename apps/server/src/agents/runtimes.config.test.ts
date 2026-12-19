import { tmpdir } from "node:os";
import { afterAll, afterEach, beforeAll, expect, test, vi } from "vitest";
import type { SysboxPort } from "../runtime/docker/sysbox.ts";
import { testRef } from "../test/principals.ts";
import type { MountCheckContext } from "../workspace/mounts.ts";
import type { Effective } from "./config-resolver.ts";
import { AgentStartError } from "./errors.ts";
import { EventBus } from "./event-bus.ts";
import { notices, parseConfigNotice } from "./notices.ts";
import { AgentRuntimes } from "./runtimes.ts";
import type { PrepareStart, StartedOf } from "./start.ts";
import { ev, FakeDriver } from "./testing/fake-driver.ts";
import { testHarnesses } from "./testing/harnesses.ts";
import { insertAgent } from "./testing/rows.ts";
import {
  noForward,
  noopTokens,
  okSpec,
  RuntimeHarness,
  replyAsAgent,
  silentLog,
  testEffective,
} from "./testing/runtime-harness.ts";

/** I2 §6.2, §7.3: what `AgentRuntimes` adds for the config flow (started, the notice, nextImage), over a test DB. */
const h = new RuntimeHarness();
beforeAll(() => h.setup());
afterAll(() => h.close());
const closers: (() => Promise<void>)[] = [];
afterEach(async () => {
  for (const close of closers.splice(0)) await close();
});

let n = 0;
/** The agents whose agent.yaml names `harness: claude\nrunner: this-machine-docker` (the runtime of record); every other is local. */
const dockerIds = new Set<string>();
/** The agents whose runtime of record is `unknown` at load (agent.yaml broken then). */
const unknownIds = new Set<string>();
const runtimeOfId = (id: string) => (dockerIds.has(id) ? "docker" : "local");
/** The agents whose agent.yaml has `docker.enabled: true` (the Docker inside setting). */
const dockerOnIds = new Set<string>();
async function agent(o: { docker?: boolean } = {}) {
  n += 1;
  const id = `rc${n}`;
  await insertAgent(h.t.sql, { id, handle: `rc-${n}` });
  if (o.docker) dockerIds.add(id);
  return id;
}

/** A world: runtimes over a fake driver; every start's `extra` is recorded, and each agent starts with its own config. */
function world(
  o: {
    /** The image each Docker agent's config resolves to at load; a throw is a config invalid at load. */
    imageAtLoad?: (agentId: string) => string;
    /** The host's Sysbox port, as the runtimes get it (T-11 ruling §3). */
    sysbox?: SysboxPort;
  } = {},
) {
  const driver = new FakeDriver();
  const extras: { agentId: string; loaded: StartedOf }[] = [];
  const effectives = new Map<string, Effective>();
  const pulled: string[] = [];
  const prepareStart: PrepareStart = async (a, extra) => {
    extras.push({ agentId: a.id, loaded: extra.loaded });
    if (dockerIds.has(a.id)) {
      let image = "img:default";
      try {
        if (o.imageAtLoad) image = o.imageAtLoad(a.id);
      } catch {
        throw new AgentStartError(
          `The configuration of @${a.handle} is invalid. Fix it in Configure.`,
          "config",
        );
      }
      const effective = testEffective({ runtime: "docker", image });
      effectives.set(a.id, effective);
      return {
        ...okSpec(a),
        runtime: "docker",
        effective,
        launch: {
          image,
          mountCheck: {} as MountCheckContext,
          toolsDir: `${tmpdir()}/of-t12-tools`,
        },
      };
    }
    const spec = okSpec(a, { model: `model-of-${a.id}` });
    effectives.set(a.id, spec.effective);
    return spec;
  };
  const runtimes = new AgentRuntimes({
    store: h.store,
    bus: new EventBus(),
    harnesses: testHarnesses(driver),
    prepareStart,
    tokens: noopTokens,
    log: silentLog,
    forward: noForward,
    configs: {
      runtimeOf: async (ref) => {
        for (const id of unknownIds) if (testRef(id) === ref) return "unknown";
        for (const id of dockerIds) if (testRef(id) === ref) return "docker";
        return "local";
      },
      dockerOf: async (ref) => ({
        enabled: [...dockerOnIds].some((id) => testRef(id) === ref),
      }),
    },
    ...(o.sysbox ? { sysbox: o.sysbox } : {}),
    docker: {
      containers: {
        ensure: async () => ({
          containerId: "c1",
          action: "created" as const,
          imageId: "sha256:i",
          harnessVersions: {},
        }),
        ensureImage: async (ref: string) => {
          pulled.push(ref);
        },
        stopIfRunning: async () => true,
        forceRemove: async () => true,
        remove: async () => true,
      },
      resolver: {
        effective: async (a) => {
          if (!o.imageAtLoad) return testEffective({ runtime: runtimeOfId(a.id) });
          try {
            return testEffective({ runtime: runtimeOfId(a.id), image: o.imageAtLoad(a.id) });
          } catch {
            throw new AgentStartError(
              `The configuration of @${a.handle} is invalid. Fix it in Configure.`,
              "config",
            );
          }
        },
      },
    },
  });
  closers.push(() => runtimes.stopAll());
  const send = async (agentId: string, body: string) => {
    const row = await h.store.createMessage({
      from: { userId: "u1" },
      toAgentId: agentId,
      recipientIds: [agentId],
      body,
      urgent: false,
    });
    return runtimes.deliver(row, "human");
  };
  return { driver, runtimes, extras, effectives, pulled, send };
}

const configRows = (agentId: string) =>
  h.t.sql<{ body: string; state: string }[]>`
    select body, state from messages
    where to_id = ${agentId} and kind = 'system' and notice = 'config_changed'`;

test("every start gets `loaded`: a running agent's started config, undefined once it exits or when not loaded", async () => {
  const w = world();
  const lead = await agent();
  const other = await agent();
  await w.send(lead, "hi");
  expect(w.driver.starts).toHaveLength(1);
  expect(w.runtimes.startedOf(lead)).toBe(w.effectives.get(lead));
  await w.send(other, "hi");
  const seen = w.extras.find((e) => e.agentId === other)?.loaded;
  if (!seen) throw new Error("no start for the other agent");
  // The very function `prepareStart` got reads the runtimes, live.
  expect(seen(lead)).toBe(w.effectives.get(lead));
  expect(seen(lead)?.config.model).toBe(`model-of-${lead}`);
  expect(seen("nobody")).toBeUndefined();
  await (await w.runtimes.get(lead))?.stop();
  expect(seen(lead)).toBeUndefined();
  expect(w.runtimes.startedOf(lead)).toBeUndefined();
});

test.each([
  ["a local agent with the setting on", "local", true, undefined, "local"],
  ["a local agent with the setting off", "local", false, undefined, "off"],
  ["a Docker agent with the setting off", "docker", false, "present", "off"],
  ["a Docker agent, setting on, Sysbox present", "docker", true, "present", "on"],
  ["a Docker agent, setting on, Sysbox absent", "docker", true, "absent", "no_sysbox"],
  ["a Docker agent, setting on, Sysbox unknown", "docker", true, "unknown", "unknown"],
  ["a Docker agent, setting on, no Sysbox reading yet", "docker", true, undefined, null],
] as const)(
  "an unloaded summary reads Docker inside for %s as %s, from the setting and the peeked reading",
  async (_name, runtime, on, reading, state) => {
    const w = world({
      sysbox: {
        peek: () => reading,
        peekedAt: () => undefined,
        refresh: async () => reading ?? "unknown",
      },
    });
    const id = await agent({ docker: runtime === "docker" });
    if (on) dockerOnIds.add(id);
    const summary = await w.runtimes.liveFields(id, {
      ref: testRef(id),
      status: "hibernated",
      runtime,
    });

    expect(summary.dockerInside).toBe(state);
    expect(await w.runtimes.get(id)).toBeUndefined();
  },
);

test("an unloaded agent gets the notice through the store, merged, and is never loaded for it", async () => {
  const w = world();
  const id = await agent();
  await w.runtimes.recordConfigNotice(id, ["model: sonnet → opus"]);
  await w.runtimes.recordConfigNotice(id, ["added skill release"]);
  await w.runtimes.recordConfigNotice(id, []); // nothing to record
  expect(await w.runtimes.get(id)).toBeUndefined();
  const rows = await configRows(id);
  expect(rows).toHaveLength(1);
  expect(rows[0]?.state).toBe("pending");
  expect(parseConfigNotice(rows[0]?.body ?? "")).toEqual([
    "added skill release",
    "model: sonnet → opus",
  ]);
  // A later load queues it; the next start delivers it ahead of the message.
  await w.send(id, "hi");
  expect(w.driver.last.sent[0]?.map((m) => m.body)).toEqual([rows[0]?.body, "hi"]);
});

test("a loaded agent gets the notice through its runtime, merged in its queue", async () => {
  const w = world();
  const id = await agent();
  const rt = await w.runtimes.load(id);
  await w.runtimes.recordConfigNotice(id, ["model: sonnet → opus"]);
  await w.runtimes.recordConfigNotice(id, ["added skill release"]);
  expect(rt?.queueItems().map((i) => i.body)).toEqual([
    notices.configChanged(["added skill release", "model: sonnet → opus"]),
  ]);
  expect(await configRows(id)).toHaveLength(1);
});

test("a loaded agent's flips that cancel out leave its queue and the store without the notice", async () => {
  const w = world();
  const id = await agent();
  const rt = await w.runtimes.load(id);
  await w.runtimes.recordConfigNotice(id, ["docker inside: off → on"]);
  await w.runtimes.recordConfigNotice(id, ["docker inside: on → off"]);
  expect(rt?.queueItems()).toEqual([]);
  expect(await configRows(id)).toEqual([]);
  // The next start sends only the message.
  await w.send(id, "hi");
  expect(w.driver.last.sent[0]?.map((m) => m.body)).toEqual(["hi"]);
});

test("a runtime whose load began during the store write adopts the row", async () => {
  const w = world();
  const id = await agent();
  // The write lands after the runtime's init read its queue: the init sees nothing, the adoption queues the row.
  const real = h.store.createNotice.bind(h.store);
  const spy = vi.spyOn(h.store, "createNotice").mockImplementationOnce(async (...args) => {
    await w.runtimes.load(id);
    return real(...args);
  });
  try {
    await w.runtimes.recordConfigNotice(id, ["model: sonnet → opus"]);
  } finally {
    spy.mockRestore();
  }
  const rt = await w.runtimes.get(id);
  expect(rt?.queueItems().map((i) => i.kind)).toEqual(["notice"]);
});

test("restartChanges: the runtime's while pending; empty for an agent with no runtime", async () => {
  const w = world();
  const id = await agent();
  expect(
    (await w.runtimes.liveFields(id, { ref: id, status: "hibernated" })).restartChanges,
  ).toEqual([]);
  await w.send(id, "hi");
  const rt = await w.runtimes.get(id);
  // The agent answers the human (no end-of-loop reminder is owed), ends its turn, and starts another.
  w.driver.last.emit(ev.session("sess-1"), ev.turn());
  await rt?.settled();
  await replyAsAgent(h.store, id);
  w.driver.last.emit(ev.usage(), ev.end(), ev.turn());
  await rt?.settled();
  await w.runtimes.requestRestart(id, { changes: ["model: sonnet → opus"] });
  expect((await w.runtimes.liveFields(id, { ref: id, status: "running" })).restartChanges).toEqual([
    "model: sonnet → opus",
  ]);
  w.driver.last.emit(ev.usage(), ev.end());
  await rt?.settled();
  expect(
    (await w.runtimes.liveFields(id, { ref: id, status: "hibernated" })).restartChanges,
  ).toEqual([]);
});

test("refOf reads nextImage: set at load, refreshed by setNextImage, undefined for a config invalid at load", async () => {
  let broken = "";
  const w = world({
    imageAtLoad: (id) => {
      if (id === broken) throw new Error("invalid");
      return `img:${id}`;
    },
  });
  const good = await agent({ docker: true });
  broken = await agent({ docker: true });
  const local = await agent();
  // Never loaded: nothing to keep.
  w.runtimes.setNextImage(good, "img:ignored");
  const rtGood = await w.runtimes.load(good);
  const rtBroken = await w.runtimes.load(broken);
  const rtLocal = await w.runtimes.load(local);
  expect(rtGood?.nextImage).toBe(`img:${good}`);
  expect(rtBroken?.nextImage).toBeUndefined();
  expect(rtLocal?.nextImage).toBeUndefined();
  // The Supervisor checks and pulls nextImage before the grant.
  await w.send(good, "hi");
  await vi.waitFor(() => expect(w.driver.starts).toHaveLength(1));
  expect(w.pulled).toEqual([`img:${good}`]);
  // A config change refreshes it for the next start.
  w.runtimes.setNextImage(good, "img:next");
  expect(rtGood?.nextImage).toBe("img:next");
  expect(w.runtimes.imageRef({ runtime: "docker", image: "img:x" })).toBe("img:x");
  expect(w.runtimes.imageRef({ runtime: "local", image: "img:x" })).toBeUndefined();
  // Invalid at load: no image to check, so nothing is pulled and the start itself fails closed.
  await w.send(broken, "hi").catch(() => {});
  await rtBroken?.settled();
  expect(w.pulled).toEqual([`img:${good}`]);
});

test("refOf follows a runtime that was unknown at load once a Docker config sets nextImage", async () => {
  const w = world();
  const id = await agent({ docker: true });
  unknownIds.add(id);
  const rt = await w.runtimes.load(id);
  expect(rt?.runtime).toBe("unknown");
  expect(rt?.nextImage).toBeUndefined();
  w.runtimes.setNextImage(id, "img:fixed");
  // The Supervisor's check-and-pull must see it, or ensureContainer fails with ImageMissingError on every wake.
  await w.send(id, "hi");
  await vi.waitFor(() => expect(w.pulled).toEqual(["img:fixed"]));
});

test("a stale owner-disabled hook never overrides the owner's real state (enable and disable racing)", async () => {
  const w = world();
  const id = await agent();
  await h.t.sql`update agents set chief_of_staff = true where id = ${id}`;
  const [owner] = await h.t.sql<
    { reports_to: string }[]
  >`select reports_to from agents where id = ${id}`;
  const ownerId = owner?.reports_to ?? "";
  // The owner was disabled, then enabled; the disable's hook runs last and still says "disabled".
  await h.t.sql`update users set disabled_at = now() where id = ${ownerId}`;
  await h.t.sql`update users set disabled_at = null where id = ${ownerId}`;
  await w.runtimes.ownerDisabledChanged(ownerId, true);
  await w.send(id, "hi");
  expect(w.driver.starts).toHaveLength(1);
  await (await w.runtimes.get(id))?.stop();
  // Then disabled for real; the enable's hook runs last and still says "enabled".
  await h.t.sql`update users set disabled_at = now() where id = ${ownerId}`;
  await w.runtimes.ownerDisabledChanged(ownerId, false);
  await w.send(id, "again");
  expect(w.driver.starts).toHaveLength(1);
  await h.t.sql`update users set disabled_at = null where id = ${ownerId}`;
});
