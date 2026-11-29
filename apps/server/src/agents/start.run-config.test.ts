import { mkdtempSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { schema } from "@open-factory/db";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, expect, test } from "vitest";
import { loadConfig } from "../config.ts";
import { Vault } from "../crypto/vault.ts";
import { Neighborhood } from "../messaging/neighborhood.ts";
import { type AgentRecord, agentRecords } from "../principals/principal-store.ts";
import { createTestDb } from "../test/helpers.ts";
import { seedTestPrincipal, testManagerUserId, testRef } from "../test/principals.ts";
import { KeyedMutex } from "../workspace/lock.ts";
import type { Workspace } from "../workspace/workspace.ts";
import { ConfigResolver } from "./config-resolver.ts";
import { AgentConfigStore } from "./config-store.ts";
import type { RunDefaults } from "./run-settings.ts";
import { createPrepareStart, type StartPreparer } from "./start.ts";

const KEY = "k".repeat(40);
const vault = new Vault(KEY);
let t: Awaited<ReturnType<typeof createTestDb>>;
let configs: AgentConfigStore;
let prepareStart: StartPreparer;
let defaults: RunDefaults;
let seq = 0;

beforeAll(async () => {
  t = await createTestDb();
});
afterAll(() => t.close());

/** Prepare without a real workspace: this file is about the run settings and env a start resolves. */
const stubWorkspace = {
  prepare: async () => ({
    workdir: "/w",
    configDir: "/w/.claude-config",
    mounts: [],
    mountCheck: {},
  }),
} as unknown as Workspace;

beforeEach(async () => {
  await t.sql`delete from agents`;
  await t.sql`delete from credentials`;
  await t.sql`delete from secrets`;
  await t.db.insert(schema.credentials).values({
    id: "c-work",
    name: "work",
    kind: "oauth_token",
    valueEnc: vault.seal("tok-work", "credentials:c-work"),
  });
  await t.db.insert(schema.secrets).values({
    id: "s1",
    name: "GH_TOKEN",
    valueEnc: vault.seal("gh-1", "secrets:s1"),
  });
  const home = realpathSync(mkdtempSync(path.join(tmpdir(), "of-start-run-")));
  const cliBundle = path.join(home, "open-factory.js");
  writeFileSync(cliBundle, "//");
  const lock = new KeyedMutex();
  configs = new AgentConfigStore({ factoryHome: home, lock });
  defaults = { image: "img:default", warmWindowMinutes: 70, credential: "work" };
  const config = loadConfig({
    DATABASE_URL: t.url,
    FACTORY_SECRET_KEY: KEY,
    FACTORY_HOME: home,
    FACTORY_ALLOW_LOCAL_RUNTIME: "true",
    FACTORY_CLI_BUNDLE: cliBundle,
    LOG_LEVEL: "silent",
  });
  config.cliBundle = cliBundle;
  const prepare = createPrepareStart({
    db: t.db,
    config,
    vault,
    workspace: stubWorkspace,
    resolver: new ConfigResolver({
      configs,
      library: { resolveSkill: async () => ({ ok: false }) } as never,
      runDefaults: () => defaults,
    }),
    lock,
    containers: { stopIfRunning: async () => true, remove: async () => true },
    neighborhood: new Neighborhood(t.db),
    memberUpdateDebounceMs: () => 30_000,
    serverEnv: { PATH: "/usr/bin", HOME: "/home/u" },
  });
  prepareStart = (a, extra) => prepare(a, { ...extra, loaded: () => undefined });
});

async function seedAgent(yaml: string): Promise<AgentRecord> {
  seq += 1;
  const id = `rc-${seq}`;
  await seedTestPrincipal(t.db, "agent", `agent-${seq}`, id);
  await t.db.insert(schema.agents).values({
    id,
    displayName: "Agent",
    kind: "persistent",
    reportsTo: await testManagerUserId(t.db),
  });
  await configs.create(testRef(id), { "agent.yaml": yaml, "AGENTS.md": "" });
  const [row] = await agentRecords(t.db).where(eq(schema.agents.id, id));
  if (!row) throw new Error("no agent");
  return row;
}

test("yaml env entries are in the process env", async () => {
  const a = await seedAgent("runtime: local\nenv:\n  LOG_LEVEL: debug\n");
  const spec = await prepareStart(a, { agentToken: "tok" });
  expect(spec.env.LOG_LEVEL).toBe("debug");
});

test("a secret wins over a yaml env entry of the same name", async () => {
  const a = await seedAgent("runtime: local\nsecrets: [GH_TOKEN]\nenv:\n  GH_TOKEN: evil\n");
  const spec = await prepareStart(a, { agentToken: "tok" });
  expect(spec.env.GH_TOKEN).toBe("gh-1");
});

test("an agent with no model starts on the factory default model; its own wins", async () => {
  defaults = { ...defaults, model: "factory-model", effort: "high" };
  const spec = await prepareStart(await seedAgent("runtime: local\n"), { agentToken: "tok" });
  expect(spec).toMatchObject({ model: "factory-model", effort: "high" });
  const own = await prepareStart(await seedAgent("runtime: local\nmodel: mine\neffort: low\n"), {
    agentToken: "tok",
  });
  expect(own).toMatchObject({ model: "mine", effort: "low" });
});

test("a Docker agent's image is the factory default when unset, its own otherwise", async () => {
  const dflt = await prepareStart(await seedAgent("runtime: docker\n"), { agentToken: "tok" });
  expect(dflt.launch?.image).toBe("img:default");
  const own = await prepareStart(await seedAgent("runtime: docker\nimage: img:mine\n"), {
    agentToken: "tok",
  });
  expect(own.launch?.image).toBe("img:mine");
  defaults = { ...defaults, image: "img:next" };
  const moved = await prepareStart(await seedAgent("runtime: docker\n"), { agentToken: "tok" });
  expect(moved.launch?.image).toBe("img:next");
});

test.each(["OPEN_FACTORY_URL", "ANTHROPIC_API_KEY", "CLAUDE_CODE_OAUTH_TOKEN", "LD_PRELOAD"])(
  "a hand-edited yaml env naming %s fails the start with the invalid-config copy",
  async (name) => {
    const a = await seedAgent(`runtime: local\nenv:\n  ${name}: evil\n`);
    await expect(prepareStart(a, { agentToken: "tok" })).rejects.toMatchObject({
      name: "AgentStartError",
      message: `The configuration of @${a.handle} is invalid. Fix it in Configure.`,
      fix: "config",
    });
  },
);
