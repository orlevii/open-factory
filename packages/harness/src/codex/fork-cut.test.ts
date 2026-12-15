import { readFileSync } from "node:fs";
import { describe, expect, test } from "vitest";
import { lastCompletedTurn } from "./fork-cut.ts";

// Real rollouts recorded from codex-cli 0.172.0 (gpt-6-luna) under Brownie (B2 Task 6), scrubbed: long instruction and
// tool texts elided, reasoning content dropped. rollout-inflight is the parent's rollout as Brownie read it for a
// fork: turn 1 completed (its last token_count has last_token_usage.total_tokens 14190), turn 2 still running in a
// gated shell call with a second message (MANGO) steered into it. rollout-no-complete was copied while turn 1 ran.
// rollout-compacted (T-18, same CLI and model): two turns, then `thread/compact/start` (its own turn, with a
// `compacted` entry and a `task_complete`), reduced to the turn events, token counts and the compaction; a turn still
// running is added after it.
const fixture = (name: string) =>
  readFileSync(new URL(`./__fixtures__/${name}.jsonl`, import.meta.url), "utf8");

describe("lastCompletedTurn", () => {
  test("the last task_complete turn is the cut; an in-flight turn after it is ignored", () => {
    expect(lastCompletedTurn(fixture("rollout-inflight"))).toEqual({
      turnId: "01a26084-29a9-7c80-a983-0f7163584595",
      contextTokens: 14190,
      contextWindow: 258400,
    });
  });

  test("right after a compaction, the cut is the compaction's own turn; the running turn after it is ignored", () => {
    expect(lastCompletedTurn(fixture("rollout-compacted"))).toEqual({
      turnId: "01a276bb-d102-7d82-9f4e-d90f00af244c",
      contextTokens: 15432,
      contextWindow: 258400,
    });
  });

  test("the window comes from the cut's token_count; a rollout without it gives none", () => {
    const line = (payload: object) => JSON.stringify({ type: "event_msg", payload });
    const usage = (total: number, window?: number) =>
      line({
        type: "token_count",
        info: {
          last_token_usage: { total_tokens: total },
          ...(window ? { model_context_window: window } : {}),
        },
      });
    const done = line({ type: "task_complete", turn_id: "t-1" });
    expect(lastCompletedTurn([usage(10, 1_000_000), usage(20), done].join("\n"))).toEqual({
      turnId: "t-1",
      contextTokens: 20,
    });
    expect(lastCompletedTurn([usage(20, 400_000), done].join("\n"))).toEqual({
      turnId: "t-1",
      contextTokens: 20,
      contextWindow: 400_000,
    });
  });

  test("no completed turn gives undefined", () => {
    expect(lastCompletedTurn(fixture("rollout-no-complete"))).toBeUndefined();
    expect(lastCompletedTurn("")).toBeUndefined();
  });
});
