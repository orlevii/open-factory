import { existsSync } from "node:fs";
import { schema } from "@open-factory/db";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, expect, test } from "vitest";
import { seedConfigAgent } from "../agents/testing/config-agents.ts";
import { ApiError } from "../errors.ts";
import { seedTestUser } from "../test/principals.ts";
import { human, makeProfileHarness, type ProfileHarness } from "./testing/profile-harness.ts";

let h: ProfileHarness;

beforeAll(async () => {
  h = await makeProfileHarness();
  await seedTestUser(h.db, "or");
});
afterAll(() => h.close());

const rowOf = async (name: string) =>
  (await h.db.select().from(schema.profiles).where(eq(schema.profiles.name, name)))[0];

test("Review Focus 2: a profile named only in an archived agent's may_spawn can't be deleted", async () => {
  h.write("designer");
  await h.idx.scan();
  const lead = await seedConfigAgent(h.db, h.home, {
    handle: "lead",
    yaml: "runtime: docker\nmay_spawn: [designer]\n",
    archived: true,
  });
  const err = await h.idx.remove("designer", human).catch((e: unknown) => e);
  expect(err).toBeInstanceOf(ApiError);
  const e = err as ApiError;
  expect(e.status).toBe(409);
  expect(e.code).toBe("profile_in_use");
  expect(e.message).toBe(
    `Can't delete designer: <@${lead.ref}|lead> may spawn it. Remove it from their Spawning first.`,
  );
  expect(e.extra).toEqual({ agents: [{ ref: lead.ref, handle: "lead", archived: true }] });
  expect(existsSync(h.dirOf("designer"))).toBe(true);
  expect(await rowOf("designer")).toBeDefined();
});

test("every non-terminated spawner is listed, sorted by handle; a terminated one doesn't count", async () => {
  h.write("writer");
  await h.idx.scan();
  const b = await seedConfigAgent(h.db, h.home, {
    handle: "bea",
    yaml: "runtime: docker\nmay_spawn: [writer, designer]\n",
  });
  const a = await seedConfigAgent(h.db, h.home, {
    handle: "abe",
    yaml: "runtime: docker\nmay_spawn: [writer]\n",
  });
  await seedConfigAgent(h.db, h.home, {
    handle: "gone",
    yaml: "runtime: docker\nmay_spawn: [writer]\n",
    terminated: true,
  });
  const e = (await h.idx.remove("writer", human).catch((x: unknown) => x)) as ApiError;
  expect(e.message).toBe(
    `Can't delete writer: <@${a.ref}|abe>, <@${b.ref}|bea> may spawn it. Remove it from their Spawning first.`,
  );
  expect((await h.idx.detail("writer")).spawnableBy).toEqual([
    { ref: a.ref, handle: "abe", archived: false },
    { ref: b.ref, handle: "bea", archived: false },
  ]);
  const counts = await h.idx.spawnableByCounts();
  expect(counts.get("writer")).toBe(2);
  expect(counts.get("designer")).toBe(2);
});

test("with no references, remove deletes the folder and the row", async () => {
  h.write("lonely");
  await h.idx.scan();
  expect(await rowOf("lonely")).toBeDefined();
  await h.idx.remove("lonely", human);
  expect(existsSync(h.dirOf("lonely"))).toBe(false);
  expect(await rowOf("lonely")).toBeUndefined();
  expect((await h.idx.spawnableByCounts()).get("lonely")).toBeUndefined();
});
