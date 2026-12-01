import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, expect, test } from "vitest";
import { ConfigReadModel } from "../agents/config-read-model.ts";
import { AgentConfigStore } from "../agents/config-store.ts";
import { seedConfigAgent } from "../agents/testing/config-agents.ts";
import { createTestDb } from "../test/helpers.ts";
import { seedTestUser } from "../test/principals.ts";
import { KeyedMutex } from "../workspace/lock.ts";
import { FactorySettings } from "./factory-settings.ts";

/** S10 §8.1, §8.2: the single settings row, loaded at boot and swapped on update. */
let db: Awaited<ReturnType<typeof createTestDb>>;
let home: string;
let readModel: ConfigReadModel;
let userId: string;
beforeEach(async () => {
  db = await createTestDb();
  userId = (await seedTestUser(db.db, "or")).id;
  home = mkdtempSync(path.join(tmpdir(), "settings-"));
  readModel = new ConfigReadModel({
    db: db.db,
    configs: new AgentConfigStore({ factoryHome: home, lock: new KeyedMutex() }),
  });
});
afterEach(() => db.close());

const BASE = {
  warmWindowMinutes: 70,
  memberUpdateDebounceSeconds: 30,
  loopGuardMessages: 10,
  loopGuardWindowMinutes: 10,
  defaultRuntime: "docker",
};

test("load reads the seeded row", async () => {
  const s = await FactorySettings.load(db.db, readModel);
  expect(s.get()).toEqual({ ...BASE, updatedAt: null, updatedBy: null });
  expect(s.warmWindowMinutes()).toBe(70);
  expect(s.memberUpdateDebounceMs()).toBe(30_000);
  expect(s.loopGuardMessages()).toBe(10);
  expect(s.loopGuardWindowMs()).toBe(600_000);
});

test("update persists, swaps the copy and tells the listeners", async () => {
  const s = await FactorySettings.load(db.db, readModel);
  const seen: unknown[] = [];
  s.onChange((prev, next) => seen.push({ prev, next }));
  await s.update({ memberUpdateDebounceSeconds: 0 }, userId);
  expect(s.memberUpdateDebounceMs()).toBe(0);
  expect(s.warmWindowMinutes()).toBe(70);
  expect(s.get()).toMatchObject({ updatedBy: userId });
  expect(s.get().updatedAt).toBeInstanceOf(Date);
  expect(seen).toEqual([{ prev: BASE, next: { ...BASE, memberUpdateDebounceSeconds: 0 } }]);
  const reloaded = await FactorySettings.load(db.db, readModel);
  expect(reloaded.get()).toMatchObject({ memberUpdateDebounceSeconds: 0, updatedBy: userId });
});

test("a listener that throws is logged; the update still completes and later listeners still run", async () => {
  const errors: unknown[] = [];
  const s = await FactorySettings.load(db.db, readModel, { error: (obj) => errors.push(obj) });
  const boom = new Error("boom");
  const seen: number[] = [];
  s.onChange(() => {
    throw boom;
  });
  s.onChange((_prev, next) => seen.push(next.warmWindowMinutes));
  await s.update({ warmWindowMinutes: 3 }, userId);
  expect(s.warmWindowMinutes()).toBe(3);
  expect(seen).toEqual([3]);
  expect(errors).toEqual([{ err: boom }]);
});

test("Review Focus 2: clearing the default credential while agents inherit it is refused, listing them (archived marked)", async () => {
  const s = await FactorySettings.load(db.db, readModel);
  await s.update({ defaultCredential: "house" }, userId);
  const heir = await seedConfigAgent(db.db, home, { handle: "heir" });
  await seedConfigAgent(db.db, home, { handle: "old-heir", archived: true });
  await seedConfigAgent(db.db, home, { handle: "heir-kid", reportsTo: heir.id });
  await seedConfigAgent(db.db, home, {
    handle: "picky",
    yaml: "runtime: local\ncredential: own\n",
  });
  await expect(s.update({ defaultCredential: undefined }, userId)).rejects.toMatchObject({
    status: 409,
    code: "credential_in_use",
    message: "In use by 2 agents.",
    extra: { usedBy: ["heir"], archivedUsedBy: ["old-heir"] },
  });
  expect(s.get().defaultCredential).toBe("house");
  // Pointing the default at another credential isn't clearing it.
  await s.update({ defaultCredential: "other" }, userId);
  expect(s.get().defaultCredential).toBe("other");
});

test("clearing the default credential nobody inherits removes the key", async () => {
  const s = await FactorySettings.load(db.db, readModel);
  await s.update({ defaultCredential: "house", defaultModel: "opus" }, userId);
  await seedConfigAgent(db.db, home, {
    handle: "picky",
    yaml: "runtime: local\ncredential: own\n",
  });
  await s.update({ defaultCredential: undefined }, userId);
  expect(s.get()).not.toHaveProperty("defaultCredential");
  expect(s.get().defaultModel).toBe("opus");
  expect((await FactorySettings.load(db.db, readModel)).get()).not.toHaveProperty(
    "defaultCredential",
  );
});

test("update returns the keys whose value changed, with the values before and after", async () => {
  const s = await FactorySettings.load(db.db, readModel);
  expect(await s.update({ defaultCredential: "house", warmWindowMinutes: 70 }, userId)).toEqual({
    changed: ["defaultCredential"],
    before: BASE,
    after: { ...BASE, defaultCredential: "house" },
  });
  expect(
    await s.update({ defaultModel: "opus", defaultCredential: "house" }, userId),
  ).toMatchObject({ changed: ["defaultModel"] });
  const cleared = await s.update({ defaultModel: undefined }, userId);
  expect(cleared.changed).toEqual(["defaultModel"]);
  expect(cleared.after).not.toHaveProperty("defaultModel");
});
