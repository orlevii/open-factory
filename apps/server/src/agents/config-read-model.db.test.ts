import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, expect, test } from "vitest";
import { createTestDb } from "../test/helpers.ts";
import { seedTestUser } from "../test/principals.ts";
import { KeyedMutex } from "../workspace/lock.ts";
import { ConfigReadModel, usesCredential } from "./config-read-model.ts";
import { AgentConfigStore } from "./config-store.ts";
import { seedConfigAgent } from "./testing/config-agents.ts";

let t: Awaited<ReturnType<typeof createTestDb>>;
let home: string;
let model: ConfigReadModel;

beforeAll(async () => {
  t = await createTestDb();
  await seedTestUser(t.db, "or");
  home = mkdtempSync(path.join(tmpdir(), "read-model-"));
  model = new ConfigReadModel({
    db: t.db,
    configs: new AgentConfigStore({ factoryHome: home, lock: new KeyedMutex() }),
  });
});
afterAll(() => t.close());

test("agentsUsing: own key, the inherited default, archived marked, spawned children follow; terminated and invalid never count", async () => {
  const own = await seedConfigAgent(t.db, home, {
    handle: "own",
    yaml: "runtime: local\ncredential: team\n",
  });
  await seedConfigAgent(t.db, home, { handle: "heir", archived: true });
  await seedConfigAgent(t.db, home, {
    handle: "other",
    yaml: "runtime: local\ncredential: else\n",
  });
  await seedConfigAgent(t.db, home, { handle: "broken", yaml: "runtime: [\n" });
  await seedConfigAgent(t.db, home, { handle: "missing", yaml: null });
  // A spawned agent's file holds no credential: it follows its spawner, never the default itself.
  const kid = await seedConfigAgent(t.db, home, { handle: "kid", reportsTo: own.id });
  await seedConfigAgent(t.db, home, { handle: "dead", reportsTo: own.id, terminated: true });

  expect(await model.agentsUsing(usesCredential("team", "team"))).toEqual([
    { id: expect.any(String), handle: "heir", archived: true },
    { id: kid.id, handle: "kid", archived: false, spawnedBy: "own" },
    { id: own.id, handle: "own", archived: false },
  ]);
  expect((await model.agentsUsing(usesCredential("team", undefined))).map((u) => u.handle)).toEqual(
    ["kid", "own"],
  );
});

test("agentsListing reads each agent's own file, spawned ones included", async () => {
  const lead = await seedConfigAgent(t.db, home, {
    handle: "lead",
    yaml: "runtime: local\nsecrets: [GH]\n",
  });
  await seedConfigAgent(t.db, home, {
    handle: "lead-kid",
    reportsTo: lead.id,
    yaml: "runtime: local\nsecrets: [GH]\n",
  });
  await seedConfigAgent(t.db, home, { handle: "lead-kid2", reportsTo: lead.id });
  expect((await model.agentsListing((y) => y.secrets.includes("GH"))).map((u) => u.handle)).toEqual(
    ["lead", "lead-kid"],
  );
});
