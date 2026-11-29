// CI only: needs Postgres (createTestDb).
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { schema } from "@open-factory/db";
import type { ConfigDoc } from "@open-factory/shared";
import { afterAll, beforeAll, expect, test } from "vitest";
import { ConfigReadModel } from "../agents/config-read-model.ts";
import { AgentConfigStore } from "../agents/config-store.ts";
import { seedConfigAgent } from "../agents/testing/config-agents.ts";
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

test("the database store reads live sources and live agents, and usedBy counts them", async () => {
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
  await db.insert(schema.skillSources).values([
    { ...base, skills: ["tdd"] },
    { ...base, skills: ["gone"], deletedAt: new Date() },
  ]);
  const home = mkdtempSync(path.join(tmpdir(), "library-db-"));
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

  const doc: ConfigDoc = { yaml: { skills: ["tdd"] }, settings: {}, mcp: { mcpServers: {} } };
  const idx = new LibraryIndex({
    db,
    readModel: new ConfigReadModel({
      db,
      configs: new AgentConfigStore({ factoryHome: home, lock: new KeyedMutex() }),
    }),
    hostClaudeDir: "/nonexistent",
    factoryHome: "/nonexistent",
    templates: () => ({
      names: async () => ["dev"],
      localSkillsOf: async () => [],
      lastValid: async () => doc,
    }),
  });
  // Each live agent's skills are its agent.yaml's: archived bob and invalid dee count for nothing.
  expect(await idx.usedBy("tdd")).toEqual({ templates: ["dev"], agents: ["ann", "cy"] });
  expect(await idx.usedBy("other")).toEqual({ templates: [], agents: ["cy"] });
  const groups = await idx.skills();
  expect(groups.map((g) => g.kind)).toEqual(["host", "source", "unknown"]);
  expect(groups[2]?.skills.map((s) => s.name)).toEqual(["other"]);
});
