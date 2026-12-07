import { afterEach, beforeEach, expect, test } from "vitest";
import { createTestDb } from "../test/helpers.ts";
import { A_HUMAN, seedTestUser } from "../test/principals.ts";
import { FactorySettings } from "./factory-settings.ts";

/** S10 §8.1, §8.2: the single settings row, loaded at boot and swapped on update. */
let db: Awaited<ReturnType<typeof createTestDb>>;
let userId: string;
beforeEach(async () => {
  db = await createTestDb();
  userId = (await seedTestUser(db.db, "or")).id;
});
afterEach(() => db.close());

const BASE = {
  warmWindowMinutes: 70,
  memberUpdateDebounceSeconds: 30,
  loopGuardMessages: 10,
  loopGuardWindowMinutes: 10,
};

test("load reads the seeded row", async () => {
  const s = await FactorySettings.load(db.db);
  expect(s.get()).toEqual({ ...BASE, updatedAt: null, updatedBy: null });
  expect(s.warmWindowMinutes()).toBe(70);
  expect(s.memberUpdateDebounceMs()).toBe(30_000);
  expect(s.loopGuardMessages()).toBe(10);
  expect(s.loopGuardWindowMs()).toBe(600_000);
});

test("update persists, swaps the copy and tells the listeners", async () => {
  const s = await FactorySettings.load(db.db);
  const seen: unknown[] = [];
  s.onChange((prev, next) => seen.push({ prev, next }));
  await s.update({ memberUpdateDebounceSeconds: 0 }, userId, A_HUMAN);
  expect(s.memberUpdateDebounceMs()).toBe(0);
  expect(s.warmWindowMinutes()).toBe(70);
  expect(s.get()).toMatchObject({ updatedBy: userId });
  expect(s.get().updatedAt).toBeInstanceOf(Date);
  expect(seen).toEqual([{ prev: BASE, next: { ...BASE, memberUpdateDebounceSeconds: 0 } }]);
  const reloaded = await FactorySettings.load(db.db);
  expect(reloaded.get()).toMatchObject({ memberUpdateDebounceSeconds: 0, updatedBy: userId });
});

test("a listener that throws is logged; the update still completes and later listeners still run", async () => {
  const errors: unknown[] = [];
  const s = await FactorySettings.load(db.db, { error: (obj) => errors.push(obj) });
  const boom = new Error("boom");
  const seen: number[] = [];
  s.onChange(() => {
    throw boom;
  });
  s.onChange((_prev, next) => seen.push(next.warmWindowMinutes));
  await s.update({ warmWindowMinutes: 3 }, userId, A_HUMAN);
  expect(s.warmWindowMinutes()).toBe(3);
  expect(seen).toEqual([3]);
  expect(errors).toEqual([{ err: boom }]);
});

test("update returns the keys whose value changed, with the values before and after", async () => {
  const s = await FactorySettings.load(db.db);
  expect(await s.update({ warmWindowMinutes: 70, loopGuardMessages: 4 }, userId, A_HUMAN)).toEqual({
    changed: ["loopGuardMessages"],
    before: BASE,
    after: { ...BASE, loopGuardMessages: 4 },
  });
});
