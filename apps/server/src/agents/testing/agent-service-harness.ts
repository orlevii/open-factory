import { randomUUID } from "node:crypto";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { schema } from "@open-factory/db";
import type { Actor, AgentSummary, IdentityChanges } from "@open-factory/shared";
import { vi } from "vitest";
import { loadConfig } from "../../config.ts";
import { testKitIndex } from "../../kits/testing/fake-kits.ts";
import type { PeerChange } from "../../messaging/router.ts";
import { ProfileIndex } from "../../profiles/profile-index.ts";
import { createTestDb } from "../../test/helpers.ts";
import { hostOnlyLibrary } from "../../test/library.ts";
import { seedTestUser } from "../../test/principals.ts";
import { KeyedMutex } from "../../workspace/lock.ts";
import { Workspace } from "../../workspace/workspace.ts";
import { AgentService } from "../agent-service.ts";
import { AgentConfigStore } from "../config-store.ts";
import { PolicyInputs } from "../policy-inputs.ts";

const silent = { debug() {}, info() {}, warn() {}, error() {} };

/**
 * An `AgentService` over a fresh test database and `FACTORY_HOME`, with the real profile index, workspace and config
 * store, and recording stand-ins for the runtimes, the router and the bus (no process ever starts). The factory
 * defaults are the mutable `defaults`.
 */
export async function makeAgentServiceHarness() {
  const t = await createTestDb();
  const home = mkdtempSync(path.join(tmpdir(), "agent-svc-"));
  const hostClaude = mkdtempSync(path.join(tmpdir(), "agent-svc-host-"));
  const config = loadConfig({
    DATABASE_URL: t.url,
    FACTORY_SECRET_KEY: "k".repeat(40),
    FACTORY_HOME: home,
    FACTORY_HOST_CLAUDE_DIR: hostClaude,
  });
  const library = hostOnlyLibrary(hostClaude, home);
  const lock = new KeyedMutex();
  const policy = new PolicyInputs({ db: t.db, defaultRuntime: () => defaults.runtime });
  const configs = new AgentConfigStore({ factoryHome: home, lock });
  const kits = testKitIndex({ db: t.db, factoryHome: home, library, configs, policy });
  const profiles = new ProfileIndex({ db: t.db, config, library, policy, configs, kits });
  const workspace = new Workspace({ factoryHome: home, library, cliBundle: home, lock });
  const defaults: {
    /** The factory's local-runtime gate. */
    allowLocal: boolean;
    credential?: string;
    runtime: "docker" | "local";
    model?: string;
    effort?: "low" | "medium" | "high" | "xhigh" | "max";
  } = { allowLocal: true, runtime: "docker" };
  const runtimes = {
    get: vi.fn(async (_id: string) => undefined),
    refresh: vi.fn(async (_id: string) => {}),
    requestRestart: vi.fn(async (_id: string, _o?: unknown) => {}),
    liveFields: vi.fn(async () => ({
      status: "hibernated" as const,
      turnOpen: false,
      restartPending: false,
      restartWaitingOn: 0,
      restartChanges: [],
    })),
  };
  const peerEvents: { id: string; change: PeerChange }[] = [];
  const router = {
    peerEvents: vi.fn(async (id: string, change: PeerChange) => {
      peerEvents.push({ id, change });
    }),
    snapshot: vi.fn(async () => ({ managerId: null, peerIds: [] })),
  };
  const bus = { publishAll: vi.fn() };
  const publishPrincipal = vi.fn(async (_id: string) => {});
  const svc = new AgentService({
    db: t.db,
    profiles,
    kits,
    workspace,
    lock,
    configs,
    runtimes: runtimes as never,
    log: silent,
    router: router as never,
    policy,
    bus,
    publishPrincipal,
    localRuntimeAllowed: () => defaults.allowLocal,
    runDefaults: () => ({
      image: "img:1",
      warmWindowMinutes: 60,
      ...(defaults.credential ? { credential: defaults.credential } : {}),
      ...(defaults.model ? { model: defaults.model } : {}),
      ...(defaults.effort ? { effort: defaults.effort } : {}),
    }),
    defaultRuntime: () => defaults.runtime,
  });
  await seedTestUser(t.db, "or");

  return {
    t,
    db: t.db,
    sql: t.sql,
    home,
    svc,
    profiles,
    workspace,
    configs,
    lock,
    kits,
    policy,
    library,
    runtimes,
    router,
    peerEvents,
    bus,
    publishPrincipal,
    defaults,
    configDir: (ref: string) => path.join(home, "agents", ref, "config"),
    workdir: (ref: string) => path.join(home, "agents", ref, "workspace"),
    /** `profiles/<name>/` with the given profile.yaml text and an AGENTS.md, plus any other files. */
    writeProfile(name: string, yaml: string, files: Record<string, string> = {}) {
      const d = path.join(home, "profiles", name);
      mkdirSync(d, { recursive: true });
      writeFileSync(path.join(d, "profile.yaml"), yaml);
      writeFileSync(path.join(d, "AGENTS.md"), `# ${name}\n`);
      for (const [rel, content] of Object.entries(files)) {
        mkdirSync(path.dirname(path.join(d, rel)), { recursive: true });
        writeFileSync(path.join(d, rel), content);
      }
      return d;
    },
    async addCredential(name: string) {
      const id = randomUUID();
      await t.db
        .insert(schema.credentials)
        .values({ id, name, kind: "oauth_token", valueEnc: Buffer.from("x") });
      return id;
    },
    async addProject(name: string) {
      const hostPath = mkdtempSync(path.join(tmpdir(), "agent-svc-repo-"));
      await t.db.insert(schema.projects).values({ id: randomUUID(), name, hostPath });
      return hostPath;
    },
    close: () => t.close(),
  };
}
export type AgentServiceHarness = Awaited<ReturnType<typeof makeAgentServiceHarness>>;

/**
 * An identity change straight through the service (no config lock or version check, which `ConfigService.configure`
 * adds): plan, write, then the refresh, peer events and restarts. The services' own tests use it.
 */
export async function updateIdentity(
  svc: AgentService,
  ref: string,
  b: IdentityChanges,
  actor: Actor,
): Promise<AgentSummary> {
  const plan = await svc.planUpdate(ref, b, actor);
  await svc.writePlan(plan);
  return (await plan.after()).agent;
}
