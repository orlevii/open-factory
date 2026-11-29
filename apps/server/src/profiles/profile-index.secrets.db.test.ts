import { schema } from "@open-factory/db";
import { afterAll, beforeAll, expect, test } from "vitest";
import { makeProfileHarness, type ProfileHarness } from "./testing/profile-harness.ts";

let h: ProfileHarness;
beforeAll(async () => {
  h = await makeProfileHarness();
});
afterAll(() => h.close());

const row = (name: string, secrets: Record<string, string> | null, valid: boolean) =>
  h.db.insert(schema.profiles).values({
    name,
    path: `/p/${name}`,
    config: secrets && ({ secrets, bundledSkills: [] } as never),
    contentHash: name,
    valid,
    scannedAt: new Date(),
  });

test("usingSecret lists profiles naming the key, invalid-but-parsed included, sorted", async () => {
  await row("zeta", { A: "k1" }, true);
  await row("alpha", { A: "k1", B: "k1" }, true);
  await row("broken", { A: "k1" }, false);
  await row("unparsed", null, false);
  await row("other", { A: "k2" }, true);
  expect(await h.idx.usingSecret("k1")).toEqual(["alpha", "broken", "zeta"]);
  expect(await h.idx.usingSecret("k2")).toEqual(["other"]);
  expect(await h.idx.usingSecret("none")).toEqual([]);
});
