import type { AgentUsageRow, Totals } from "@open-factory/shared";
import { expect, test } from "vitest";
import { groupAgents } from "./usage-section";

const totals = (costUsd: number): Totals => ({
  costUsd,
  costComplete: true,
  inputTokens: 1,
  outputTokens: 1,
  cacheWriteTokens: 0,
  cachedInputTokens: 0,
  turns: 1,
});
const row = (
  ref: string,
  kind: AgentUsageRow["kind"],
  cost: number,
  spawner?: string,
): AgentUsageRow => ({
  ref,
  handle: ref,
  displayName: ref,
  kind,
  ...(spawner ? { spawner: { ref: spawner, handle: spawner } } : {}),
  archived: false,
  terminated: false,
  own: totals(cost),
  total: totals(cost),
});

test("an agent a branch spawned sits under the branch's parent, beside the branch (I2)", () => {
  const { used, children } = groupAgents([
    row("lead", "persistent", 5),
    row("lead-pricing", "branch", 2, "lead"),
    row("kid", "ephemeral", 1, "lead-pricing"),
  ]);
  expect(used.map((a) => a.ref)).toEqual(["lead"]);
  expect(children.get("lead")?.map((a) => a.ref)).toEqual(["lead-pricing", "kid"]);
  expect(children.has("lead-pricing")).toBe(false);
});

test("an agent whose branch spawner's parent isn't listed sits under the branch", () => {
  const { used, children } = groupAgents([
    row("lead-pricing", "branch", 2, "lead"),
    row("kid", "ephemeral", 1, "lead-pricing"),
  ]);
  expect(used.map((a) => a.ref)).toEqual(["lead-pricing"]);
  expect(children.get("lead-pricing")?.map((a) => a.ref)).toEqual(["kid"]);
});
