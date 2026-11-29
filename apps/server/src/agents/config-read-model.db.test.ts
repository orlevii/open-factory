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
    yaml: "runtime: local\nsecrets: {GH_TOKEN: gh}\n",
  });
  await seedConfigAgent(t.db, home, {
    handle: "lead-kid",
    reportsTo: lead.id,
    yaml: "runtime: local\nsecrets: {GH_TOKEN: gh}\n",
  });
  await seedConfigAgent(t.db, home, { handle: "lead-kid2", reportsTo: lead.id });
  expect(
    (await model.agentsListing((y) => Object.values(y.secrets).includes("gh"))).map(
      (u) => u.handle,
    ),
  ).toEqual(["lead", "lead-kid"]);
});

test("inheritors: per default, the agents whose own file sets none; a spawned child's credential follows its spawner; terminated and invalid never count", async () => {
  const lead = await seedConfigAgent(t.db, home, {
    handle: "inh-lead",
    yaml: "runtime: local\nmodel: opus\n",
  });
  await seedConfigAgent(t.db, home, {
    handle: "inh-own",
    yaml: "runtime: local\nmodel: opus\neffort: high\nimage: x/y:1\ncredential: mine\n",
  });
  await seedConfigAgent(t.db, home, { handle: "inh-old", archived: true });
  await seedConfigAgent(t.db, home, { handle: "inh-broken", yaml: "runtime: [\n" });
  // The child's own file sets an effort; its credential is its spawner's, which inherits.
  await seedConfigAgent(t.db, home, {
    handle: "inh-kid",
    reportsTo: lead.id,
    yaml: "runtime: local\neffort: low\ncredential: ignored\n",
  });
  await seedConfigAgent(t.db, home, { handle: "inh-dead", reportsTo: lead.id, terminated: true });

  const got = await model.inheritors();
  const pick = (us: { handle: string; archived: boolean }[]) =>
    us.filter((u) => u.handle.startsWith("inh-")).map((u) => [u.handle, u.archived]);
  expect(pick(got.model)).toEqual([
    ["inh-kid", false],
    ["inh-old", true],
  ]);
  expect(pick(got.effort)).toEqual([
    ["inh-lead", false],
    ["inh-old", true],
  ]);
  expect(pick(got.image)).toEqual([
    ["inh-kid", false],
    ["inh-lead", false],
    ["inh-old", true],
  ]);
  expect(pick(got.credential)).toEqual([
    ["inh-kid", false],
    ["inh-lead", false],
    ["inh-old", true],
  ]);
});
