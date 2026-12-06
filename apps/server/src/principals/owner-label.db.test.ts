import { schema } from "@open-factory/db";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, expect, test } from "vitest";
import { createTestDb } from "../test/helpers.ts";
import { seedTestUser } from "../test/principals.ts";
import { ownerLabel } from "./owner-label.ts";

let t: Awaited<ReturnType<typeof createTestDb>>;
beforeAll(async () => {
  t = await createTestDb();
});
afterAll(async () => t.close());

// Each test uses its own first name so the shared database never makes two tests collide.
test("a unique first name labels with the first name only", async () => {
  const u = await seedTestUser(t.db, "or-solo", "u-or-solo", "Orsolo Levi");
  expect(await ownerLabel(t.db, u.id)).toBe("Orsolo's Chief of Staff");
});

test("two owners sharing a first name get the last initial", async () => {
  const a = await seedTestUser(t.db, "pat-l", "u-pat-l", "Pat Levi");
  const b = await seedTestUser(t.db, "pat-c", "u-pat-c", "Pat Cohen");
  expect(await ownerLabel(t.db, a.id)).toBe("Pat L.'s Chief of Staff");
  expect(await ownerLabel(t.db, b.id)).toBe("Pat C.'s Chief of Staff");
});

test("still colliding on first name and initial falls back to the full name", async () => {
  const a = await seedTestUser(t.db, "sam-1", "u-sam-1", "Sam Levi");
  const b = await seedTestUser(t.db, "sam-2", "u-sam-2", "Sam Levi");
  expect(await ownerLabel(t.db, a.id)).toBe("Sam Levi's Chief of Staff");
  expect(await ownerLabel(t.db, b.id)).toBe("Sam Levi's Chief of Staff");
});

test("a disabled user still counts for a collision", async () => {
  const a = await seedTestUser(t.db, "kim-l", "u-kim-l", "Kim Levi");
  const b = await seedTestUser(t.db, "kim-c", "u-kim-c", "Kim Cohen");
  await t.db.update(schema.users).set({ disabledAt: new Date() }).where(eq(schema.users.id, b.id));
  expect(await ownerLabel(t.db, a.id)).toBe("Kim L.'s Chief of Staff");
});
