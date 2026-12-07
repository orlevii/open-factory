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

// Two people with the very same full name get the very same label: nothing in a name tells them apart, so this is
// unavoidable (the label is a courtesy, never an identity: the ref is).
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

test.each([
  ["a mention", "<@k7x2m9qd|cto> Levi", "@k7x2m9qd|cto's Chief of Staff"],
  ["quotes and brackets", 'Ev"il> x', "Evil's Chief of Staff"],
  ["accents, apostrophes and hyphens", "Zoë O'Neil-Smith", "Zoë's Chief of Staff"],
])("a name with %s never leaves mention syntax in the label", async (_n, name, want) => {
  const slug = `lbl-${Math.random().toString(36).slice(2, 8)}`;
  const u = await seedTestUser(t.db, slug, `u-${slug}`, name);
  const label = await ownerLabel(t.db, u.id);
  expect(label).toBe(want);
  expect(label).not.toMatch(/[<>"]/);
});

test("two owners sharing the first name and the last initial both fall to their full names", async () => {
  const a = await seedTestUser(t.db, "ola-levi", "u-ola-levi", "Ola Levi");
  const b = await seedTestUser(t.db, "ola-lopez", "u-ola-lopez", "Ola Lopez");
  expect(await ownerLabel(t.db, a.id)).toBe("Ola Levi's Chief of Staff");
  expect(await ownerLabel(t.db, b.id)).toBe("Ola Lopez's Chief of Staff");
});

test("a single-word name labels with itself, alone or beside a first-name twin", async () => {
  const solo = await seedTestUser(t.db, "ori", "u-ori", "Ori");
  expect(await ownerLabel(t.db, solo.id)).toBe("Ori's Chief of Staff");
  const twin = await seedTestUser(t.db, "ori-levi", "u-ori-levi", "Ori Levi");
  expect(await ownerLabel(t.db, solo.id)).toBe("Ori's Chief of Staff");
  expect(await ownerLabel(t.db, twin.id)).toBe("Ori L.'s Chief of Staff");
});

test("a name of only brackets and quotes is labelled by the email's local part, never an empty first name", async () => {
  const u = await seedTestUser(t.db, "ghost-user", "u-ghost-user", '<>"');
  expect(await ownerLabel(t.db, u.id)).toBe("ghost-user's Chief of Staff");
});

test.each([
  [
    "a name of only brackets, with a usable email",
    "<>",
    "mailbox@x.io",
    "mailbox's Chief of Staff",
  ],
  [
    "a name and an email local part both of only brackets",
    "<>",
    '"<>"@x.io',
    "Someone's Chief of Staff",
  ],
])("%s still gives a readable label", async (_n, name, email, want) => {
  const slug = `fb-${Math.random().toString(36).slice(2, 8)}`;
  const u = await seedTestUser(t.db, slug, `u-${slug}`, name);
  await t.db.update(schema.users).set({ email }).where(eq(schema.users.id, u.id));
  expect(await ownerLabel(t.db, u.id)).toBe(want);
});
