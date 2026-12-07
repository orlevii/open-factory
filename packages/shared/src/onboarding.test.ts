import { expect, test } from "vitest";
import { createChiefOfStaffBodySchema } from "./chief-of-staff.ts";
import { onboardingQuerySchema } from "./onboarding.ts";

test.each([
  ["x".repeat(80), true],
  ["x".repeat(81), false],
  ["  padded  ", true],
])("the preview's name and create's displayName agree on %j", (name, ok) => {
  expect(onboardingQuerySchema.safeParse({ credential: "work", name }).success).toBe(ok);
  expect(
    createChiefOfStaffBodySchema.safeParse({ credential: "work", displayName: name }).success,
  ).toBe(ok);
});

test.each([undefined, "", "   "])("a blank preview name (%j) means the default name", (name) => {
  expect(onboardingQuerySchema.parse({ credential: "work", name }).name).toBeUndefined();
});
