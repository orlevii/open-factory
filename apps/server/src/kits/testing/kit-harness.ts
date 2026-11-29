import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { schema } from "@open-factory/db";
import type { Actor } from "@open-factory/shared";
import type { ConfigChanges } from "../../agents/config-changes.ts";
import { ConfigReadModel } from "../../agents/config-read-model.ts";
import { AgentConfigStore } from "../../agents/config-store.ts";
import { PolicyInputs } from "../../agents/policy-inputs.ts";
import { seedConfigAgent } from "../../agents/testing/config-agents.ts";
import { loadConfig } from "../../config.ts";
import { fileHash, ProfileIndex } from "../../profiles/profile-index.ts";
import { createTestDb } from "../../test/helpers.ts";
import { hostOnlyLibrary, writeHostSkill } from "../../test/library.ts";
import { seedTestUser } from "../../test/principals.ts";
import { KeyedMutex } from "../../workspace/lock.ts";
import { KitIndex } from "../kit-index.ts";

export const human: Actor = { kind: "human", ref: "k7x2m9qd", handle: "or" };
/** A manage_org agent: the index judges an actor by its kind alone, so no agent row is needed. */
export const agent: Actor = { kind: "agent", id: "id-hr", ref: "h4r7b0tq", handle: "hr-bot" };

/**
 * A `KitIndex` over a fresh test database and a tmp `FACTORY_HOME`, with host skills `tdd` and `gh`, a `ProfileIndex`
 * (profile carriers) and helpers to seed agents, secrets and projects. `default` is ensured, as at boot. Given
 * `changes`, kit writes go through its `kitSaved`, as in the app.
 */
export async function makeKitHarness(o: { changes?: () => Pick<ConfigChanges, "kitSaved"> } = {}) {
  const t = await createTestDb();
  await seedTestUser(t.db, "or");
  const home = mkdtempSync(path.join(tmpdir(), "kits-"));
  const hostClaude = mkdtempSync(path.join(tmpdir(), "kits-host-"));
  for (const n of ["tdd", "gh"]) writeHostSkill(hostClaude, n);
  const config = loadConfig({
    DATABASE_URL: t.url,
    FACTORY_SECRET_KEY: "k".repeat(40),
    FACTORY_HOME: home,
    FACTORY_HOST_CLAUDE_DIR: hostClaude,
  });
  const defaults: { runtime: "docker" | "local" } = { runtime: "docker" };
  const policy = new PolicyInputs({ db: t.db, defaultRuntime: () => defaults.runtime });
  const configs = new AgentConfigStore({ factoryHome: home, lock: new KeyedMutex() });
  const library = hostOnlyLibrary(hostClaude, home);
  const readModel = new ConfigReadModel({ db: t.db, configs });
  const idx = new KitIndex({
    db: t.db,
    factoryHome: home,
    library,
    readModel,
    policy,
    ...(o.changes ? { changes: o.changes } : {}),
  });
  const profiles = new ProfileIndex({ db: t.db, config, library, policy, configs, kits: idx });
  await idx.ensureDefault();
  const dirOf = (n: string) => path.join(home, "kits", n);
  const fileOf = (n: string, f: string) => path.join(dirOf(n), f);
  return {
    t,
    db: t.db,
    home,
    idx,
    configs,
    library,
    profiles,
    defaults,
    dirOf,
    fileOf,
    read: (n: string, f: string) => readFileSync(fileOf(n, f), "utf8"),
    hashOf: (n: string, f: string) => {
      const p = fileOf(n, f);
      return existsSync(p) ? fileHash(readFileSync(p)) : null;
    },
    /** `kits/<name>/` with the given files; kit.yaml defaults to a one-line description. */
    write(name: string, files: Record<string, string> = {}) {
      const all = { "kit.yaml": `description: The ${name} kit.\n`, ...files };
      for (const [rel, content] of Object.entries(all)) {
        mkdirSync(path.dirname(fileOf(name, rel)), { recursive: true });
        writeFileSync(fileOf(name, rel), content);
      }
      return dirOf(name);
    },
    /** A bundled skill `kits/<kit>/skills/<skill>/SKILL.md`. */
    bundle(kit: string, skill: string) {
      const d = path.join(dirOf(kit), "skills", skill);
      mkdirSync(d, { recursive: true });
      writeFileSync(path.join(d, "SKILL.md"), `---\nname: ${skill}\ndescription: x\n---\n`);
      return d;
    },
    /** A profile folder (indexed), e.g. one that carries a kit. */
    async profile(name: string, yaml: string) {
      const d = path.join(home, "profiles", name);
      mkdirSync(d, { recursive: true });
      writeFileSync(path.join(d, "profile.yaml"), yaml);
      writeFileSync(path.join(d, "AGENTS.md"), `# ${name}\n`);
      await profiles.scanOne(name);
    },
    agentWith: (a: Parameters<typeof seedConfigAgent>[2]) => seedConfigAgent(t.db, home, a),
    async secret(key: string) {
      await t.db
        .insert(schema.secrets)
        .values({ id: randomUUID(), key, displayName: key, valueEnc: Buffer.from("x") });
    },
    async project(name: string) {
      const dir = mkdtempSync(path.join(tmpdir(), `kits-proj-${name}-`));
      await t.db.insert(schema.projects).values({ id: randomUUID(), name, hostPath: dir });
    },
    close: () => t.close(),
  };
}
export type KitHarness = Awaited<ReturnType<typeof makeKitHarness>>;
