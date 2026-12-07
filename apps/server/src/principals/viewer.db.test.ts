import { schema } from "@open-factory/db";
import { and, eq, inArray } from "drizzle-orm";
import { afterAll, beforeAll, expect, test } from "vitest";
import { createTestDb } from "../test/helpers.ts";
import { seedTestPrincipal, seedTestUser } from "../test/principals.ts";
import { SYSTEM, type Viewer, viewerOfAgent, visibleAgents, visiblePrincipals } from "./viewer.ts";

let t: Awaited<ReturnType<typeof createTestDb>>;
const ids: Record<string, string> = {};

async function seedAgent(handle: string, ownerId: string, chiefOfStaff: boolean) {
  const p = await seedTestPrincipal(t.db, "agent", handle);
  await t.db
    .insert(schema.agents)
    .values({ id: p.id, displayName: handle, reportsTo: ownerId, chiefOfStaff });
  return p.id;
}

beforeAll(async () => {
  t = await createTestDb();
  const o = await seedTestUser(t.db, "vo");
  const b = await seedTestUser(t.db, "vb");
  ids.o = o.id;
  ids.b = b.id;
  ids.c = await seedAgent("v-cos", o.id, true);
  ids.bAgent = await seedAgent("v-b-agent", b.id, false);
  ids.oOther = await seedAgent("v-o-other", o.id, false);
});
afterAll(async () => t.close());

const viewers: [string, boolean, () => Promise<Viewer>][] = [
  ["the owner", true, async () => ({ kind: "human", userId: ids.o as string })],
  ["the Chief of Staff itself", true, () => viewerOfAgent(t.db, ids.c as string)],
  ["the system", true, async () => SYSTEM],
  ["another human", false, async () => ({ kind: "human", userId: ids.b as string })],
  ["another human's agent", false, () => viewerOfAgent(t.db, ids.bAgent as string)],
  ["the owner's other agent", false, () => viewerOfAgent(t.db, ids.oOther as string)],
];

test.each(viewers)("%s sees the Chief of Staff: %s", async (_name, sees, make) => {
  const v = await make();
  const mine = Object.values(ids);
  const rows = await t.db
    .select({ id: schema.agents.id })
    .from(schema.agents)
    .where(and(inArray(schema.agents.id, mine), visibleAgents(v)));
  expect(rows.some((r) => r.id === ids.c)).toBe(sees);
  // Regular agents are visible to everyone.
  expect(rows.some((r) => r.id === ids.bAgent)).toBe(true);
});

test("visiblePrincipals keeps humans and hides the Chief of Staff from a stranger", async () => {
  const rows = await t.db
    .select({ id: schema.principals.id })
    .from(schema.principals)
    .leftJoin(schema.agents, eq(schema.agents.id, schema.principals.id))
    .where(
      and(
        inArray(schema.principals.id, Object.values(ids)),
        visiblePrincipals({ kind: "human", userId: ids.b as string }),
      ),
    );
  const got = rows.map((r) => r.id);
  expect(got).toContain(ids.o);
  expect(got).not.toContain(ids.c);
});

test("visiblePrincipals shows the owner its own Chief of Staff, and every human", async () => {
  const rows = await t.db
    .select({ id: schema.principals.id })
    .from(schema.principals)
    .leftJoin(schema.agents, eq(schema.agents.id, schema.principals.id))
    .where(
      and(
        inArray(schema.principals.id, Object.values(ids)),
        visiblePrincipals({ kind: "human", userId: ids.o as string }),
      ),
    );
  const got = rows.map((r) => r.id);
  expect(got).toContain(ids.c);
  expect(got).toContain(ids.b);
  expect(got).toContain(ids.bAgent);
});
