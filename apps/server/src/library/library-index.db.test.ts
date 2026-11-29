// CI only: needs Postgres (createTestDb).
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { schema } from "@open-factory/db";
import { afterAll, beforeAll, expect, test } from "vitest";
import { ConfigReadModel } from "../agents/config-read-model.ts";
import { AgentConfigStore } from "../agents/config-store.ts";
import { PolicyInputs } from "../agents/policy-inputs.ts";
import { seedConfigAgent } from "../agents/testing/config-agents.ts";
import { loadConfig } from "../config.ts";
import { fakeKitRefs } from "../kits/testing/fake-kits.ts";
import { ProfileIndex } from "../profiles/profile-index.ts";
import { createTestDb } from "../test/helpers.ts";
import { seedTestUser } from "../test/principals.ts";
import { KeyedMutex } from "../workspace/lock.ts";
import { LibraryIndex } from "./library-index.ts";

let tdb: Awaited<ReturnType<typeof createTestDb>>;
beforeAll(async () => {
  tdb = await createTestDb();
  await seedTestUser(tdb.db, "or");
});
afterAll(async () => {
  await tdb.close();
});

test("the database store reads live sources, live agents and indexed profiles; bundled skills form profile groups", async () => {
  const { db } = tdb;
  const base = {
    kind: "github" as const,
    repo: "acme/x",
    subpath: "",
    branch: "main",
    commit: "a".repeat(40),
    state: "ready" as const,
    startedAt: new Date(),
    addedById: "u-or",
    addedAt: new Date(),
  };
  const [live] = await db
    .insert(schema.skillSources)
    .values([
      { ...base, skills: ["tdd"] },
      { ...base, skills: ["gone"], deletedAt: new Date() },
    ])
    .returning();
  const home = mkdtempSync(path.join(tmpdir(), "library-db-"));
  // The live source's fetched code, so tdd resolves and a profile listing it is valid.
  const cache = path.join(home, "state", "library", "github", live?.id ?? "", base.commit, "tdd");
  mkdirSync(cache, { recursive: true });
  writeFileSync(path.join(cache, "SKILL.md"), "---\nname: tdd\n---\n# tdd\n");
  const agent = (handle: string, skills: string[], o: { archived?: boolean } = {}) =>
    seedConfigAgent(db, home, {
      handle,
      yaml: `runtime: local\nskills: [${skills.join(", ")}]\n`,
      ...o,
    });
  await agent("ann", ["tdd"]);
  await agent("bob", ["tdd"], { archived: true });
  await agent("cy", ["other", "tdd"]);
  // An invalid agent.yaml lists nothing.
  await seedConfigAgent(db, home, { handle: "dee", yaml: "skills: [tdd]\nbogus: 1\n" });

  // Two profiles on disk, indexed by the real ProfileIndex: designer lists tdd and bundles x; ops lists other.
  const profile = (name: string, yaml: string) => {
    mkdirSync(path.join(home, "profiles", name), { recursive: true });
    writeFileSync(path.join(home, "profiles", name, "profile.yaml"), yaml);
    writeFileSync(path.join(home, "profiles", name, "AGENTS.md"), `# ${name}\n`);
  };
  profile("designer", "description: Designs.\nskills: [tdd]\n");
  mkdirSync(path.join(home, "profiles", "designer", "skills", "x"), { recursive: true });
  writeFileSync(
    path.join(home, "profiles", "designer", "skills", "x", "SKILL.md"),
    "---\nname: x\ndescription: bundled one\n---\n# x\n",
  );
  // A profile whose listed skill resolves nowhere is invalid, but it still lists the name.
  profile("ops", "description: Operates.\nskills: [other]\n");
  const configs = new AgentConfigStore({ factoryHome: home, lock: new KeyedMutex() });
  const idx: LibraryIndex = new LibraryIndex({
    db,
    readModel: new ConfigReadModel({ db, configs }),
    hostClaudeDir: "/nonexistent",
    factoryHome: home,
    profiles: () => profiles,
  });
  const profiles = new ProfileIndex({
    db,
    config: loadConfig({
      DATABASE_URL: tdb.url,
      FACTORY_SECRET_KEY: "k".repeat(40),
      FACTORY_HOME: home,
    }),
    library: idx,
    policy: new PolicyInputs({ db, defaultRuntime: () => "docker" }),
    configs,
    kits: fakeKitRefs(),
  });
  expect((await profiles.scan()).map((r) => [r.name, r.valid])).toEqual([
    ["designer", true],
    ["ops", false],
  ]);
  // Each live agent's skills are its agent.yaml's: archived bob and invalid dee count for nothing.
  expect(await idx.usedBy("tdd")).toEqual({ profiles: ["designer"], agents: ["ann", "cy"] });
  expect(await idx.usedBy("other")).toEqual({ profiles: ["ops"], agents: ["cy"] });
  const groups = await idx.skills();
  expect(groups.map((g) => g.group)).toEqual([
    "host",
    expect.stringMatching(/^source:/),
    "profile:designer",
    "unknown",
  ]);
  expect(groups[2]).toMatchObject({
    kind: "profile",
    profile: "designer",
    skills: [
      { name: "x", description: "bundled one", state: "ok", usedBy: { profiles: 0, agents: 0 } },
    ],
  });
  expect(groups[3]?.skills.map((s) => s.name)).toEqual(["other"]);
  expect(await idx.fileText("profile:designer", "x", "SKILL.md")).toContain("bundled one");
});
