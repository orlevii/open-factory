import { readFileSync } from "node:fs";
import { describe, expect, test } from "vitest";
import { lastCompletedTurn } from "./fork-cut.ts";

// Hand-built rollouts in the shape Codex 0.172 writes (no live recording; see the B0 spike doc): session_meta, then per
// turn task_started, the messages, token_count events and, once the turn ends, task_complete. Turn 1 completes with a
// last_token_usage.total_tokens of 1200 on its final token_count; turn 2 in the first fixture is still running.
const fixture = (name: string) =>
  readFileSync(new URL(`./__fixtures__/${name}.jsonl`, import.meta.url), "utf8");

describe("lastCompletedTurn", () => {
  test("the last task_complete turn is the cut; an in-flight turn after it is ignored", () => {
    expect(lastCompletedTurn(fixture("rollout-inflight"))).toEqual({
      turnId: "turn-1",
      contextTokens: 1200,
    });
  });

  test("no completed turn gives undefined", () => {
    expect(lastCompletedTurn(fixture("rollout-no-complete"))).toBeUndefined();
    expect(lastCompletedTurn("")).toBeUndefined();
  });
});
