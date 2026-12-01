import { expect, test } from "vitest";
import { HARNESS_FIXED, HARNESS_POLICIES, HARNESSES, harnessIdSchema } from "./index.ts";

test("harnessIdSchema accepts claude and codex only", () => {
  expect(harnessIdSchema.safeParse("claude").success).toBe(true);
  expect(harnessIdSchema.safeParse("codex").success).toBe(true);
  expect(harnessIdSchema.safeParse("gemini").success).toBe(false);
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

test("Claude's permission policy: a removed deny rule or a changed mode loosens; an added rule doesn't", () => {
  const p = HARNESS_POLICIES.claude;
  const doc = (mode: string, deny: string[]) =>
    p.read({
      yaml: { permission_mode: mode },
      settings: { permissions: { deny } },
      mcp: { mcpServers: {} },
    });
  expect(p.loosens(doc("auto", ["a"]), doc("auto", ["a", "b"]))).toEqual([]);
  expect(p.loosens(doc("auto", ["a", "b"]), doc("auto", ["a"]))).toMatchObject([
    { file: "settings.json", message: "Deny rules can only be removed by a human." },
  ]);
  expect(p.loosens(doc("auto", []), doc("bypass", []))).toMatchObject([
    { message: "permission_mode can only be changed by a human." },
  ]);
});
