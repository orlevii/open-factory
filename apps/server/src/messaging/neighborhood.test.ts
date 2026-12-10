import { afterAll, beforeAll, expect, test } from "vitest";
import { insertAgent } from "../agents/testing/rows.ts";
import { SYSTEM } from "../principals/viewer.ts";
import { createTestDb } from "../test/helpers.ts";
import { principalSql } from "../test/principals.ts";
import { Neighborhood } from "./neighborhood.ts";

let t: Awaited<ReturnType<typeof createTestDb>>;
beforeAll(async () => {
  t = await createTestDb();
  await t.sql.unsafe(principalSql("u1", "human", "or"));
  await t.sql`insert into users (id, name, email) values ('u1','Or','or@x.io')`;
  const a = (handle: string, reportsTo?: string, archived?: boolean, terminated?: boolean) =>
    insertAgent(t.sql, {
      id: handle,
      handle,
      displayName: handle,
      reportsTo,
      archived,
      terminatedAt: terminated ? new Date() : null,
    });
  await a("ceo");
  await a("ops");
  await a("lead", "ceo");
  await a("dev", "lead");
  await a("pm", "lead");
  await a("old", "lead", true);
  await a("gone", "lead", false, true);
});
afterAll(async () => t.close());

test("manager, peers and reports; archived and terminated excluded; top-level agents are peers", async () => {
  const n = new Neighborhood(t.db);
  const dev = await n.of("dev", SYSTEM);
  expect(dev.manager?.handle).toBe("lead");
  expect(dev.peers.map((a) => a.handle)).toEqual(["pm"]);
  expect(dev.reports).toEqual([]);
  const lead = await n.of("lead", SYSTEM);
  expect(lead.reports.map((a) => a.handle)).toEqual(["dev", "pm"]);
  const ceo = await n.of("ceo", SYSTEM);
  expect(ceo.manager).toBeNull();
  expect(ceo.peers.map((a) => a.handle)).toEqual(["ops"]);
  expect(await n.humans()).toEqual([
    { ref: expect.stringMatching(/^[0-9a-z]{8}$/), handle: "or", name: "Or" },
  ]);
  expect((await n.all(SYSTEM)).map((a) => a.handle)).toEqual(["ceo", "dev", "lead", "ops", "pm"]);
});

test.each([
  ["another agent of the owner", { kind: "agent", agentId: "ceo", actsFor: null } as const, false],
  ["the owner's view (the system)", SYSTEM, true],
])("vis row 11: a Chief of Staff is a peer and in `all` for %s: %s", async (_who, viewer, sees) => {
  await insertAgent(t.sql, { id: "aide", handle: "aide", displayName: "aide", reportsTo: "u1" });
  await t.sql`update agents set chief_of_staff = true where id = 'aide'`;
  try {
    const n = new Neighborhood(t.db);
    const ceo = await n.of("ceo", viewer);
    expect(ceo.peers.map((a) => a.handle).includes("aide")).toBe(sees);
    expect(ceo.peers.map((a) => a.handle)).toContain("ops");
    expect((await n.all(viewer)).map((a) => a.handle).includes("aide")).toBe(sees);
  } finally {
    await t.sql`delete from agents where id = 'aide'`;
    await t.sql`delete from principals where id = 'aide'`;
    await t.sql`delete from credentials where id = 'cred-aide'`;
  }
});

test("below lists the whole subtree with depth, live only, and stops at 32 levels", async () => {
  await insertAgent(t.sql, { id: "top", handle: "top", displayName: "top" });
  await insertAgent(t.sql, { id: "a", handle: "a", displayName: "a", reportsTo: "top" });
  await insertAgent(t.sql, { id: "b", handle: "b", displayName: "b", reportsTo: "a" });
  await insertAgent(t.sql, {
    id: "c",
    handle: "c",
    displayName: "c",
    reportsTo: "a",
    archived: true,
  });
  await insertAgent(t.sql, {
    id: "gt",
    handle: "gt",
    displayName: "gt",
    reportsTo: "a",
    terminatedAt: new Date(),
  });
  const n = new Neighborhood(t.db);
  const live = await n.below("top", SYSTEM, { archived: false });
  expect(live.map((x) => [x.handle, x.depth])).toEqual([
    ["a", 1],
    ["b", 2],
  ]);
  const withArchived = await n.below("top", SYSTEM, { archived: true });
  expect(withArchived.map((x) => [x.handle, x.depth])).toEqual([
    ["a", 1],
    ["b", 2],
    ["c", 2],
  ]);
  await insertAgent(t.sql, { id: "d0", handle: "d0", displayName: "d0" });
  for (let i = 1; i <= 34; i++) {
    await insertAgent(t.sql, {
      id: `d${i}`,
      handle: `d${i}`,
      displayName: `d${i}`,
      reportsTo: `d${i - 1}`,
    });
  }
  const deep = await n.below("d0", SYSTEM, { archived: false });
  expect(deep).toHaveLength(32);
  expect(Math.max(...deep.map((x) => x.depth))).toBe(32);
});
