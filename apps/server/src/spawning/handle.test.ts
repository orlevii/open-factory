import { expect, test } from "vitest";
import { randomSuffix, spawnHandle } from "./handle.ts";

const r = () => "abcde";
test.each([
  ["designer", undefined, { ok: true, handle: "designer-abcde" }],
  ["tech-lead", "issue17", { ok: true, handle: "tech-lead-issue17-abcde" }],
  ["tech-lead", "x-", { ok: false, message: "A suffix can't end with a hyphen." }],
  [
    "tech-lead",
    "a".repeat(40),
    {
      ok: false,
      message: "That suffix is too long for profile tech-lead; use a shorter one.",
    },
  ],
  // 34 + 6 = 40 fits; 35 + 6 = 41 doesn't.
  ["t".repeat(34), undefined, { ok: true, handle: `${"t".repeat(34)}-abcde` }],
  [
    "t".repeat(35),
    undefined,
    { ok: false, message: `Profile ${"t".repeat(35)}'s name is too long to spawn from.` },
  ],
  [
    "t".repeat(34),
    "x",
    {
      ok: false,
      message: `That suffix is too long for profile ${"t".repeat(34)}; use a shorter one.`,
    },
  ],
])("%s + %s", (profile, suffix, want) => {
  expect(spawnHandle(profile, suffix, r)).toEqual(want);
});

test("the random part is 5 characters of [a-z0-9]", () => {
  for (let i = 0; i < 50; i++) expect(randomSuffix()).toMatch(/^[a-z0-9]{5}$/);
  const h = spawnHandle("designer", "ux");
  expect(h.ok && h.handle).toMatch(/^designer-ux-[a-z0-9]{5}$/);
});
