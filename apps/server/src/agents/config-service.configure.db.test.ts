import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { schema } from "@open-factory/db";
import type { Actor, ConfigureAgentBody } from "@open-factory/shared";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, expect, test, vi } from "vitest";
import { ApiError } from "../errors.ts";
import { agentActor } from "../principals/agent-actor.ts";
import { agentRecords } from "../principals/principal-store.ts";
import { seedTestUser, testRef } from "../test/principals.ts";
import { ConfigChanges, dbConfigChangeAgents } from "./config-changes.ts";
import { ConfigResolver } from "./config-resolver.ts";
import { ConfigService } from "./config-service.ts";
import { CONFIG_STALE } from "./config-store.ts";
import { OrgRefusedError } from "./errors.ts";
import { EventStore } from "./event-store.ts";
import {
  type AgentServiceHarness,
  makeAgentServiceHarness,
} from "./testing/agent-service-harness.ts";
import { insertAgent } from "./testing/rows.ts";

let h: AgentServiceHarness;
let cfg: ConfigService;
const human: Actor = { kind: "human", ref: "k7x2m9qd", handle: "or" };
/** Whether the configured agent has a running process (what the file restart check needs). */
let running = false;

const rowOf = async (handle: string) => {
  const [r] = await agentRecords(h.db).where(eq(schema.principals.handle, handle));
  if (!r) throw new Error(`no agent ${handle}`);
  return r;
};
const refOf = async (handle: string) => (await rowOf(handle)).ref;
const yamlOf = async (handle: string) =>
  readFileSync(path.join(h.configDir(await refOf(handle)), "agent.yaml"), "utf8");
const versionOf = async (handle: string) =>
  (await cfg.getConfig(await refOf(handle))).identity.version;
const yamlHash = async (handle: string) =>
  (await h.configs.read(await refOf(handle)))["agent.yaml"].hash;
/**
 * The fake runtime's `config_changed` appends still in flight: `ConfigChanges` hands a running agent's append to its
 * runtime and never awaits it, so reads drain these first (else a busy CI runner reads before the insert lands).
 */
const appends: Promise<unknown>[] = [];
const drainAppends = async () => {
  while (appends.length) await Promise.all(appends.splice(0));
};
const events = async (handle: string) => {
  await drainAppends();
  return h.sql<{ payload: { changes: string[] } }[]>`
    select payload from session_events where agent_id = ${(await rowOf(handle)).id}
    and type = 'config_changed' order by seq`;
};
const restartedIds = () => h.runtimes.requestRestart.mock.calls.map(([id]) => id);
const refusal = async (p: Promise<unknown>): Promise<ApiError> => {
  const err = await p.then(
    () => undefined,
    (e: unknown) => e,
  );
  if (!(err instanceof ApiError)) throw new Error(`expected an ApiError, got ${String(err)}`);
  return err;
};
const configure = async (handle: string, body: ConfigureAgentBody, actor: Actor = human) =>
  cfg.configure(await refOf(handle), body, actor);
const create = (handle: string, reportsTo = "or") =>
  h.svc.create({ profile: "tpl", handle, reportsTo, credential: "work" }, human);

beforeAll(async () => {
  h = await makeAgentServiceHarness();
  await h.addCredential("work");
  h.writeProfile("tpl", "description: tpl.\nharness: claude\nruntime: docker\n");
  await h.profiles.scan();
  const resolver = new ConfigResolver({
    configs: h.configs,
    library: h.library,
    kits: h.kits,
    serverImage: "img:1",
    warmWindowMinutes: () => 60,
  });
  const eventStore = new EventStore(h.db);
  const runtimes = {
    get: async (id: string) =>
      running
        ? {
            hasProcess: () => true,
            live: () => ({ restartPending: false, restartChanges: [] }),
            appendConfigChanged: (by: string, changes: string[]) => {
              const p = eventStore.append(id, null, { type: "config_changed", by, changes });
              appends.push(p);
              return p;
            },
          }
        : undefined,
    startedOf: () => undefined,
    recordConfigNotice: async () => {},
    recordReportNotice: async () => {},
    requestRestart: h.runtimes.requestRestart,
    setNextImage: () => {},
    imageRef: () => "img:1",
  };
  const configChanges = new ConfigChanges({
    agents: dbConfigChangeAgents(h.db, resolver, h.configs),
    store: eventStore,
    runtimes: runtimes as never,
    bus: { publishAll: () => {} },
    log: { error: () => {} },
    resolver,
    kits: h.kits,
    profiles: { scan: async () => {} },
  });
  cfg = new ConfigService({
    db: h.db,
    store: h.configs,
    resolver,
    lock: h.lock,
    policy: h.policy,
    kits: h.kits,
    localRuntimeAllowed: () => true,
    runtimes: runtimes as never,
    configChanges,
    agents: h.svc,
    log: { error: () => {} },
  });
  await create("dev");
  await create("boss");
  await create("rep", "boss");
  await create("taken");
  // A Chief of Staff of the enabled owner "or", and one whose owner "gone" is disabled.
  await create("cos");
  await create("cos-gone");
  await seedTestUser(h.db, "gone");
  await h.sql`update agents set chief_of_staff = true where id = (select id from principals where handle = 'cos')`;
  await h.sql`update agents set chief_of_staff = true, reports_to = (select id from principals where handle = 'gone') where id = (select id from principals where handle = 'cos-gone')`;
  await h.sql`update users set disabled_at = now() where id = (select id from principals where handle = 'gone')`;
});
afterAll(async () => {
  await drainAppends();
  await h.close();
});
beforeEach(async () => {
  await drainAppends();
  running = false;
  h.runtimes.requestRestart.mockClear();
  vi.restoreAllMocks();
});

test("a stale identity version is a 409 with the stale copy, and the files are unchanged on disk", async () => {
  const before = await yamlOf("dev");
  const err = await refusal(
    configure("dev", {
      identity: { displayName: "Other", version: "stale" },
      files: {
        "agent.yaml": { content: `${before}model: opus\n`, baseHash: await yamlHash("dev") },
      },
    }),
  );
  expect(err).toMatchObject({ status: 409, code: "config_stale", message: CONFIG_STALE });
  expect(await yamlOf("dev")).toBe(before);
  expect((await rowOf("dev")).displayName).toBe("dev");
});

test("a turn ending mid-edit doesn't make the identity stale (activity, status and updated_at move)", async () => {
  const version = await versionOf("dev");
  const credId = (await h.sql<{ id: string }[]>`select id from credentials where name = 'work'`)[0]
    ?.id;
  const updated = async () =>
    (
      await h.sql<
        { at: string }[]
      >`select updated_at::text as at from agents where id = ${(await rowOf("dev")).id}`
    )[0]?.at;
  const was = await updated();
  await h.sql`update agents set last_activity_at = now() + interval '1 minute', status = 'idle',
    updated_at = now() + interval '1 minute',
    started_credential_id = ${credId ?? null} where id = ${(await rowOf("dev")).id}`;
  expect(await updated()).not.toBe(was);
  const r = await configure("dev", { identity: { displayName: "Dev One", version } });
  expect(r.saved).toEqual({ identity: true, files: false });
  expect((await rowOf("dev")).displayName).toBe("Dev One");
});

test("a handle another principal holds is a handle_taken field error, and nothing is written", async () => {
  const before = await yamlOf("dev");
  const err = await refusal(
    configure("dev", {
      identity: { handle: "taken", version: await versionOf("dev") },
      files: {
        "agent.yaml": { content: `${before}model: opus\n`, baseHash: await yamlHash("dev") },
      },
    }),
  );
  // handle_taken keeps its 409 (FIELD_STATUS), as create and the rename always answered it.
  expect(err).toMatchObject({
    status: 409,
    code: "handle_taken",
    extra: { fields: { handle: "Handle taken." } },
  });
  expect(await yamlOf("dev")).toBe(before);
  expect((await h.sql`select 1 from principals where handle = 'taken'`).length).toBe(1);
});

test("a manager in the agent's own subtree is refused with the cycle copy, and nothing is written", async () => {
  const err = await refusal(
    configure("boss", { identity: { reportsTo: "rep", version: await versionOf("boss") } }),
  );
  expect(err).toMatchObject({
    status: 400,
    extra: { fields: { reportsTo: "Can't report to its own report." } },
  });
  expect((await rowOf("boss")).reportsTo).toBe("u-or");
});

test("a valid identity and agent.yaml change save both and restart the agent", async () => {
  const before = await yamlOf("dev");
  const r = await configure("dev", {
    identity: { description: "Builds things.", version: await versionOf("dev") },
    files: { "agent.yaml": { content: `${before}model: opus\n`, baseHash: await yamlHash("dev") } },
  });
  expect(r.saved).toEqual({ identity: true, files: true });
  expect(r.failed).toBeUndefined();
  expect(r.restart.self).toBe(true);
  expect(r.files?.["agent.yaml"].content).toContain("model: opus");
  expect(r.agent.description).toBe("Builds things.");
  expect(await yamlOf("dev")).toContain("model: opus");
  expect(restartedIds()).toContain((await rowOf("dev")).id);
});

test("a colour alone saves without any restart", async () => {
  const r = await configure("dev", { identity: { color: 3, version: await versionOf("dev") } });
  expect(r.saved).toEqual({ identity: true, files: false });
  expect(r.restart).toEqual({ self: false, reports: 0 });
  expect(h.runtimes.requestRestart).not.toHaveBeenCalled();
  expect((await rowOf("dev")).color).toBe(3);
});

test("a handle alone restarts the agent and its live direct report", async () => {
  const r = await configure("boss", {
    identity: { handle: "chief", version: await versionOf("boss") },
  });
  expect(r.restart).toEqual({ self: true, reports: 1 });
  expect(r.agent.handle).toBe("chief");
  expect(restartedIds()).toEqual(
    expect.arrayContaining([(await rowOf("chief")).id, (await rowOf("rep")).id]),
  );
  await configure("chief", { identity: { handle: "boss", version: await versionOf("chief") } });
});

test("manageOrg from an agent actor is refused, and nothing is written", async () => {
  const self = await rowOf("dev");
  const agent: Actor = { kind: "agent", id: self.id, ref: testRef(self.id), handle: "dev" };
  await expect(
    configure("dev", { identity: { manageOrg: true, version: await versionOf("dev") } }, agent),
  ).rejects.toThrow(new OrgRefusedError("Only a human can grant manage_org."));
  expect((await rowOf("dev")).manageOrg).toBe(false);
});

test("a spawned agent can't be configured", async () => {
  await insertAgent(h.sql, {
    id: "kid-id",
    handle: "kid-abcd",
    kind: "ephemeral",
    reportsTo: (await rowOf("taken")).id,
  });
  const err = await refusal(
    configure("kid-abcd", { identity: { displayName: "x", version: "any" } }),
  );
  expect(err).toMatchObject({ status: 409, code: "ephemeral_agent" });
});

test("an archived agent can't be configured: 409 agent_archived, nothing written", async () => {
  await insertAgent(h.sql, {
    id: "old-id",
    handle: "old-one",
    archived: true,
    reportsTo: (await rowOf("taken")).id,
  });
  const err = await refusal(
    configure("old-one", { identity: { displayName: "x", version: "any" } }),
  );
  expect(err).toMatchObject({
    status: 409,
    code: "agent_archived",
    message: "Unarchive @old-one to change it.",
  });
  expect((await rowOf("old-one")).displayName).not.toBe("x");
});

test("an identity write that fails after the files are written: files saved, identity not, and the restart and event cover the files", async () => {
  running = true;
  vi.spyOn(h.svc, "writePlan").mockRejectedValueOnce(new Error("db down"));
  const before = await yamlOf("boss");
  const eventsBefore = (await events("boss")).length;
  const r = await configure("boss", {
    identity: { displayName: "Chief", version: await versionOf("boss") },
    files: {
      "agent.yaml": { content: `${before}effort: high\n`, baseHash: await yamlHash("boss") },
    },
  });
  expect(r.saved).toEqual({ files: true, identity: false });
  expect(r.failed).toBe("identity");
  expect(r.message).toBe("Configuration saved; identity not saved. Try again.");
  expect(r.identity).toBeUndefined();
  expect(await yamlOf("boss")).toContain("effort: high");
  expect((await rowOf("boss")).displayName).toBe("boss");
  // The file change's own restart check only: no identity restart, no report restarts.
  expect(r.restart).toEqual({ self: true, reports: 0 });
  const calls = h.runtimes.requestRestart.mock.calls as unknown as [
    string,
    { current?: unknown }?,
  ][];
  expect(calls.map(([id]) => id)).toEqual([(await rowOf("boss")).id]);
  expect(calls[0]?.[1]?.current).toBeTypeOf("function");
  const added = (await events("boss")).slice(eventsBefore);
  expect(added).toHaveLength(1);
  expect(added[0]?.payload.changes.join("\n")).toMatch(/effort/i);
});

let rowIdOf: Record<string, string> = {};
test("a files+identity save asks the agent's restart from both halves, file check first, and each live report once", async () => {
  running = true;
  rowIdOf = { boss: (await rowOf("boss")).id, rep: (await rowOf("rep")).id };
  const before = await yamlOf("boss");
  const r = await configure("boss", {
    identity: { displayName: "Chief2", version: await versionOf("boss") },
    files: {
      "agent.yaml": { content: `${before}model: opus\n`, baseHash: await yamlHash("boss") },
    },
  });
  expect(r.saved).toEqual({ identity: true, files: true });
  // Both join one pending restart in the runtime (config-service.restart.db.test.ts): the file check first, carried by
  // the identity's after-step once both writes committed (an idle agent's restart begins on the first request), then
  // the identity's own (no `current`). No second file check follows.
  const calls = h.runtimes.requestRestart.mock.calls as unknown as [
    string,
    { current?: unknown }?,
  ][];
  const boss = calls.filter(([id]) => id === rowIdOf.boss);
  expect(boss.map(([, o]) => typeof o?.current)).toEqual(["function", "undefined"]);
  expect(calls.filter(([id]) => id === rowIdOf.rep)).toHaveLength(1);
});

test("a files+colour save still restarts the agent once, through the file's check", async () => {
  running = true;
  const before = await yamlOf("dev");
  await configure("dev", {
    identity: { color: 5, version: await versionOf("dev") },
    files: {
      "agent.yaml": { content: `${before}effort: high\n`, baseHash: await yamlHash("dev") },
    },
  });
  expect(restartedIds()).toEqual([(await rowOf("dev")).id]);
});

test("the after-save step failing once both writes committed: logged, and the save still answers 200 with both saved", async () => {
  running = true;
  const real = h.svc.planUpdate.bind(h.svc);
  vi.spyOn(h.svc, "planUpdate").mockImplementationOnce(async (...args) => {
    const plan = await real(...args);
    return {
      ...plan,
      after: async () => {
        throw new Error("bus down");
      },
    };
  });
  const before = await yamlOf("taken");
  const r = await configure("taken", {
    identity: { description: "Still saved.", version: await versionOf("taken") },
    files: {
      "agent.yaml": { content: `${before}effort: low\n`, baseHash: await yamlHash("taken") },
    },
  });
  expect(r.saved).toEqual({ identity: true, files: true });
  expect(r.failed).toBeUndefined();
  expect(r.agent.description).toBe("Still saved.");
  expect(await yamlOf("taken")).toContain("effort: low");
  // The file's restart check still runs.
  expect(restartedIds()).toEqual([(await rowOf("taken")).id]);
});

test("an identity write that fails with a field error still says the spec copy", async () => {
  vi.spyOn(h.svc, "writePlan").mockRejectedValueOnce(
    new ApiError(409, "handle_taken", "That handle is taken."),
  );
  const before = await yamlOf("rep");
  const r = await configure("rep", {
    identity: { displayName: "Zed", version: await versionOf("rep") },
    files: { "agent.yaml": { content: `${before}model: opus\n`, baseHash: await yamlHash("rep") } },
  });
  expect(r.failed).toBe("identity");
  expect(r.message).toBe("Configuration saved; identity not saved. Try again.");
  expect(r.identity).toBeUndefined();
});

test("a saved identity comes back with its new values and version, and a second configure at that version succeeds", async () => {
  const r = await configure("dev", {
    identity: { description: "First.", version: await versionOf("dev") },
  });
  expect(r.saved.identity).toBe(true);
  expect(r.identity?.values.description).toBe("First.");
  expect(r.identity?.version).toBe(await versionOf("dev"));
  const again = await configure("dev", {
    identity: { description: "Second.", version: r.identity?.version ?? "" },
  });
  expect(again.saved.identity).toBe(true);
  expect(again.identity?.values.description).toBe("Second.");
});

test("a files-only configure carries no identity", async () => {
  const before = await yamlOf("taken");
  const r = await configure("taken", {
    files: {
      "agent.yaml": { content: `${before}model: opus\n`, baseHash: await yamlHash("taken") },
    },
  });
  expect(r.saved).toEqual({ identity: false, files: true });
  expect(r.identity).toBeUndefined();
});

// The rules only a human may pass, read per call: a regular agent is refused, a Chief of Staff of an enabled owner
// passes like its human, and one whose owner is disabled is refused like a regular agent.
const actors = [
  ["regular agent refused", "dev", false],
  ["Chief of Staff allowed", "cos", true],
  ["Chief of Staff of a disabled owner refused", "cos-gone", false],
] as const;
const actorOf = async (handle: string) => agentActor(h.db, (await rowOf(handle)).id);
const targetFor = async (who: string, rule: string) => {
  const handle = `t-${rule}-${who}`;
  await create(handle);
  return handle;
};

test.each(actors)("switch the runtime to local: %s", async (_n, who, allowed) => {
  const target = await targetFor(who, "runtime");
  const before = await yamlOf(target);
  const call = configure(
    target,
    {
      files: {
        "agent.yaml": {
          content: before.replace("runtime: docker", "runtime: local"),
          baseHash: await yamlHash(target),
        },
      },
    },
    await actorOf(who),
  );
  if (allowed) {
    await call;
    expect(await yamlOf(target)).toContain("runtime: local");
  } else {
    expect(await refusal(call)).toMatchObject({ status: 400, code: "config_invalid" });
    expect(await yamlOf(target)).toBe(before);
  }
});

test.each(actors)("remove a deny rule: %s", async (_n, who, allowed) => {
  const target = await targetFor(who, "deny");
  const file = path.join(h.configDir(await refOf(target)), "settings.json");
  writeFileSync(file, JSON.stringify({ permissions: { deny: ["Bash(rm:*)"] } }));
  const hash = (await h.configs.read(await refOf(target)))["settings.json"].hash;
  const call = configure(
    target,
    { files: { "settings.json": { content: "{}", baseHash: hash } } },
    await actorOf(who),
  );
  if (allowed) {
    await call;
    expect(readFileSync(file, "utf8")).toBe("{}");
  } else {
    expect(await refusal(call)).toMatchObject({ status: 400, code: "config_invalid" });
    expect(readFileSync(file, "utf8")).toContain("Bash(rm:*)");
  }
});

test.each(actors)("repair a file that doesn't parse: %s", async (_n, who, allowed) => {
  const target = await targetFor(who, "broken");
  const file = path.join(h.configDir(await refOf(target)), "mcp.json");
  writeFileSync(file, "{ broken");
  const hash = (await h.configs.read(await refOf(target)))["mcp.json"].hash;
  const call = configure(
    target,
    { files: { "mcp.json": { content: '{ "mcpServers": {} }\n', baseHash: hash } } },
    await actorOf(who),
  );
  if (allowed) {
    await call;
    expect(readFileSync(file, "utf8")).toContain("mcpServers");
  } else {
    expect(await refusal(call)).toMatchObject({ status: 409, code: "config_needs_human" });
    expect(readFileSync(file, "utf8")).toBe("{ broken");
  }
});
