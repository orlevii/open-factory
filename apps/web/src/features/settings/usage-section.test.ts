import type { AgentUsageRow, Totals } from "@brownie/shared";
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

test("an agent a session spawned sits under the session's parent, beside the session (I2)", () => {
  const { used, children } = groupAgents([
    row("lead", "persistent", 5),
    row("lead-pricing", "session", 2, "lead"),
    row("kid", "ephemeral", 1, "lead-pricing"),
  ]);
  expect(used.map((a) => a.ref)).toEqual(["lead"]);
  expect(children.get("lead")?.map((a) => a.ref)).toEqual(["lead-pricing", "kid"]);
  expect(children.has("lead-pricing")).toBe(false);
});

test("an agent whose session spawner's parent isn't listed sits under the session", () => {
  const { used, children } = groupAgents([
    row("lead-pricing", "session", 2, "lead"),
    row("kid", "ephemeral", 1, "lead-pricing"),
  ]);
  expect(used.map((a) => a.ref)).toEqual(["lead-pricing"]);
  expect(children.get("lead-pricing")?.map((a) => a.ref)).toEqual(["kid"]);
});
