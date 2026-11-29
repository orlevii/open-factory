import { readFileSync } from "node:fs";
import path from "node:path";
import { schema } from "@open-factory/db";
import type { Actor } from "@open-factory/shared";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, expect, test, vi } from "vitest";
import { agentRecords } from "../principals/principal-store.ts";
import { ConfigChanges, dbConfigChangeAgents } from "./config-changes.ts";
import { ConfigResolver } from "./config-resolver.ts";
import { ConfigService } from "./config-service.ts";
import { EventBus } from "./event-bus.ts";
import { EventStore } from "./event-store.ts";
import { AgentRuntimes } from "./runtimes.ts";
import {
  type AgentServiceHarness,
  makeAgentServiceHarness,
} from "./testing/agent-service-harness.ts";
import { ev, FakeDriver } from "./testing/fake-driver.ts";
import { noForward, noopTokens, okSpec, silentLog } from "./testing/runtime-harness.ts";

/**
 * A configure save against real runtimes (a fake driver): the restart a save asks for, as the runtime holds it. The
 * identity half (`AgentService`) and the file half (`ConfigChanges`) both reach the same `AgentRuntimes`.
 */
let h: AgentServiceHarness;
let cfg: ConfigService;
let runtimes: AgentRuntimes;
let driver: FakeDriver;
let credentialId = "";
const human: Actor = { kind: "human", ref: "k7x2m9qd", handle: "or" };

const rowOf = async (handle: string) => {
  const [r] = await agentRecords(h.db).where(eq(schema.principals.handle, handle));
  if (!r) throw new Error(`no agent ${handle}`);
  return r;
};

beforeAll(async () => {
  h = await makeAgentServiceHarness();
  credentialId = await h.addCredential("work");
  h.writeProfile("tpl", "description: tpl.\nruntime: docker\n");
  await h.profiles.scan();
  const resolver = new ConfigResolver({
    configs: h.configs,
    library: h.library,
    kits: h.kits,
    runDefaults: () => ({ image: "img:1", warmWindowMinutes: 60 }),
  });
  const agents = dbConfigChangeAgents(h.db, resolver, h.configs);
  const store = new EventStore(h.db);
  driver = new FakeDriver();
  runtimes = new AgentRuntimes({
    store,
    bus: new EventBus(),
    driver,
    // Each start runs on the agent's real effective config: `started` is what a later save is compared against.
    prepareStart: async (a) => {
      const effective = await agents.currentEffective(a.id);
      if (!effective) throw new Error(`no effective config for ${a.handle}`);
      return { ...okSpec(a), credentialId, effective };
    },
    tokens: noopTokens,
    log: silentLog,
    forward: noForward,
    configs: { runtimeOf: async () => "local" },
  });
  // The identity half's runtime port, through the same runtimes.
  h.runtimes.get.mockImplementation(((id: string) => runtimes.get(id)) as never);
  h.runtimes.refresh.mockImplementation((id: string) => runtimes.refresh(id));
  h.runtimes.requestRestart.mockImplementation((id: string, o?: unknown) =>
    runtimes.requestRestart(id, o as never),
  );
  const configChanges = new ConfigChanges({
    agents,
    store,
    runtimes,
    bus: { publishAll: () => {} },
    log: { error: () => {} },
    resolver,
    kits: h.kits,
    profiles: { scan: async () => {} },
    runDefaults: () => ({ image: "img:1", warmWindowMinutes: 60 }),
  });
  cfg = new ConfigService({
    db: h.db,
    store: h.configs,
    resolver,
    lock: h.lock,
    policy: h.policy,
    kits: h.kits,
    localRuntimeAllowed: () => true,
    runtimes,
    configChanges,
    agents: h.svc,
    log: { error: () => {} },
  });
  await h.svc.create({ profile: "tpl", handle: "ada", reportsTo: "or", credential: "work" }, human);
});
afterAll(async () => {
  await runtimes.stopAll();
  await h.close();
});

/** Started, its first turn done and a second one open: a restart stays pending until that turn ends. */
async function busy(handle: string) {
  const { id } = await rowOf(handle);
  const row = await new EventStore(h.db).createMessage({
    from: { userId: "u-or" },
    toAgentId: id,
    recipientIds: [id],
    body: "hi",
    urgent: false,
  });
  await runtimes.deliver(row, "human");
  driver.last.emit(...ev.fullTurn("sess-1"), ev.turn());
  const rt = await runtimes.get(id);
  await rt?.settled();
  if (!rt?.hasProcess()) throw new Error("no process");
  return rt;
}

test("a rename and a model change on a running agent: one pending restart, and its changes list the model change", async () => {
  const rt = await busy("ada");
  const { ref } = await rowOf("ada");
  const yaml = readFileSync(path.join(h.configDir(ref), "agent.yaml"), "utf8");
  const spy = vi.spyOn(rt, "requestRestart");
  const r = await cfg.configure(
    ref,
    {
      identity: { handle: "adaline", version: (await cfg.getConfig(ref)).identity.version },
      files: {
        "agent.yaml": {
          content: `${yaml}model: opus\n`,
          baseHash: (await h.configs.read(ref))["agent.yaml"].hash,
        },
      },
    },
    human,
  );
  expect(r.saved).toEqual({ identity: true, files: true });
  expect(r.restart.self).toBe(true);
  await rt.settled();
  // Every request joined the one pending restart: the process is still the first and only one.
  expect(spy).toHaveBeenCalled();
  expect(driver.starts).toHaveLength(1);
  const live = rt.live();
  expect(live.restartPending).toBe(true);
  expect(live.restartChanges.join("\n")).toMatch(/model: .*opus/);
  // The open turn ends: exactly one restart (a hibernate that applies the changes), never a second.
  driver.last.emit(ev.usage(), ev.end());
  await rt.settled();
  expect(rt.live().restartPending).toBe(false);
  expect(driver.starts).toHaveLength(1);
});
