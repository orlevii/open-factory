import { schema } from "@open-factory/db";
import { actsAsHuman } from "@open-factory/shared";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, expect, test } from "vitest";
import { createTestDb } from "../test/helpers.ts";
import { seedTestPrincipal, seedTestUser } from "../test/principals.ts";
import { agentActor } from "./agent-actor.ts";

let t: Awaited<ReturnType<typeof createTestDb>>;
beforeAll(async () => {
  t = await createTestDb();
});
afterAll(async () => t.close());

async function seedAgent(handle: string, ownerId: string, chiefOfStaff: boolean) {
  const p = await seedTestPrincipal(t.db, "agent", handle);
  await t.db
    .insert(schema.agents)
    .values({ id: p.id, displayName: handle, reportsTo: ownerId, chiefOfStaff });
  return p;
}

test("a Chief of Staff of an enabled owner acts for them", async () => {
  const owner = await seedTestUser(t.db, "cos-owner");
  const cos = await seedAgent("cos-enabled", owner.id, true);
  const actor = await agentActor(t.db, cos.id);
  expect(actor).toEqual({
    kind: "agent",
    id: cos.id,
    ref: cos.ref,
    handle: "cos-enabled",
    actsFor: owner.id,
    chiefOfStaff: true,
  });
  expect(actsAsHuman(actor)).toBe(true);
});

test("a Chief of Staff of a disabled owner acts for nobody, and is still marked a Chief of Staff", async () => {
  const owner = await seedTestUser(t.db, "cos-gone");
  const cos = await seedAgent("cos-disabled", owner.id, true);
  await t.db
    .update(schema.users)
    .set({ disabledAt: new Date() })
    .where(eq(schema.users.id, owner.id));
  const actor = await agentActor(t.db, cos.id);
  expect(actor.kind === "agent" && actor.actsFor).toBeUndefined();
  expect(actsAsHuman(actor)).toBe(false);
  // Its actions are still recorded (spec §6.2): the marker doesn't depend on the owner.
  expect(actor.chiefOfStaff).toBe(true);
});

test("a regular agent acts for nobody and is not marked a Chief of Staff", async () => {
  const owner = await seedTestUser(t.db, "reg-owner");
  const reg = await seedAgent("regular-one", owner.id, false);
  const actor = await agentActor(t.db, reg.id);
  expect(actor.kind === "agent" && actor.actsFor).toBeUndefined();
  expect(actor.chiefOfStaff).toBeUndefined();
  expect(actsAsHuman(actor)).toBe(false);
});

test("an unknown agent is an error", async () => {
  await expect(agentActor(t.db, "nope")).rejects.toThrow();
});
