import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import type { Actor } from "@open-factory/shared";
import { AgentConfigStore } from "../../agents/config-store.ts";
import { PolicyInputs } from "../../agents/policy-inputs.ts";
import { loadConfig } from "../../config.ts";
import { testKitIndex } from "../../kits/testing/fake-kits.ts";
import { createTestDb } from "../../test/helpers.ts";
import { hostOnlyLibrary, writeHostSkill } from "../../test/library.ts";
import { KeyedMutex } from "../../workspace/lock.ts";
import { fileHash, ProfileIndex } from "../profile-index.ts";

export const human: Actor = { kind: "human", ref: "k7x2m9qd", handle: "or" };
/** A manage_org agent: the index judges an actor by its kind alone, so no agent row is needed. */
export const agent: Actor = { kind: "agent", id: "id-hr", ref: "h4r7b0tq", handle: "hr-bot" };

/**
 * A `ProfileIndex` over a fresh test database and a tmp `FACTORY_HOME`, with host skills `tdd` and `release`.
 */
export async function makeProfileHarness() {
  const t = await createTestDb();
  const home = mkdtempSync(path.join(tmpdir(), "profiles-"));
  const hostClaude = mkdtempSync(path.join(tmpdir(), "profiles-host-"));
  for (const n of ["tdd", "release"]) writeHostSkill(hostClaude, n);
  const config = loadConfig({
    DATABASE_URL: t.url,
    FACTORY_SECRET_KEY: "k".repeat(40),
    FACTORY_HOME: home,
    FACTORY_HOST_CLAUDE_DIR: hostClaude,
  });
  const policy = new PolicyInputs({ db: t.db });
  const configs = new AgentConfigStore({ factoryHome: home, lock: new KeyedMutex() });
  const library = hostOnlyLibrary(hostClaude, home);
  const kits = testKitIndex({ db: t.db, factoryHome: home, library, configs, policy });
  /** The vault's secret values by key, as the proxy password's value check reads them (browser spec §8.7). */
  const secretValues = new Map<string, string>();
  const idx = new ProfileIndex({
    db: t.db,
    config,
    library,
    policy,
    configs,
    kits,
    secretValue: async (key) => secretValues.get(key),
  });
  const dirOf = (n: string) => path.join(home, "profiles", n);
  const fileOf = (n: string, f: string) => path.join(dirOf(n), f);
  return {
    t,
    db: t.db,
    home,
    idx,
    kits,
    configs,
    secretValues,
    dirOf,
    fileOf,
    read: (n: string, f: string) => readFileSync(fileOf(n, f), "utf8"),
    hashOf: (n: string, f: string) => {
      const p = fileOf(n, f);
      return existsSync(p) ? fileHash(readFileSync(p)) : null;
    },
    /** `profiles/<name>/` with the given files; profile.yaml and AGENTS.md default to a valid minimal pair. */
    write(name: string, files: Record<string, string> = {}) {
      const all = {
        "profile.yaml": `harness: claude\ndescription: The ${name} profile.\n`,
        "AGENTS.md": `# ${name}\n`,
        ...files,
      };
      for (const [rel, content] of Object.entries(all)) {
        mkdirSync(path.dirname(fileOf(name, rel)), { recursive: true });
        writeFileSync(fileOf(name, rel), content);
      }
      return dirOf(name);
    },
    close: () => t.close(),
  };
}
export type ProfileHarness = Awaited<ReturnType<typeof makeProfileHarness>>;
