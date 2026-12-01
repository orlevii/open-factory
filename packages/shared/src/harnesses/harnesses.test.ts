import { expect, test } from "vitest";
import { HARNESS_FIXED, HARNESSES, harnessIdSchema } from "./index.ts";

test("harnessIdSchema accepts claude only", () => {
  expect(harnessIdSchema.safeParse("claude").success).toBe(true);
  expect(harnessIdSchema.safeParse("codex").success).toBe(false);
  expect(harnessIdSchema.safeParse(undefined).success).toBe(false);
});

test("Claude Code declares spec 6.2's capabilities", () => {
  const c = HARNESSES.claude.capabilities;
  const { midTurnInput, ...flags } = c;
  expect(Object.values(flags).every((v) => v === true)).toBe(true);
  expect(midTurnInput).toBe("tool-boundary");
  expect(HARNESSES.claude.label).toBe("Claude Code");
  expect(HARNESSES.claude.yamlKeys).toEqual(["permission_mode"]);
});

test("the refusal copy", () => {
  expect(HARNESS_FIXED).toBe("An agent's harness can't change.");
});
