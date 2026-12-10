/**
 * Spec §7.5: the cut point of a Codex rollout JSONL. `turnId` is the `turn_id` of the last `task_complete` event (what
 * `thread/fork { lastTurnId }` takes); a turn still running after it has no `task_complete` and is ignored.
 * `contextTokens` is `last_token_usage.total_tokens` of the last `token_count` event before that `task_complete`, and
 * `contextWindow` (B3 Q91) that same event's `model_context_window`, when it has one. No completed turn is `undefined`.
 */
export function lastCompletedTurn(
  rollout: string,
): { turnId: string; contextTokens: number; contextWindow?: number } | undefined {
  let tokens = 0;
  let window: number | undefined;
  let found: { turnId: string; contextTokens: number; contextWindow?: number } | undefined;
  for (const raw of rollout.split("\n")) {
    if (!raw.trim()) continue;
    let o: unknown;
    try {
      o = JSON.parse(raw);
    } catch {
      continue;
    }
    const e = o as {
      type?: unknown;
      payload?: {
        type?: unknown;
        turn_id?: unknown;
        info?: {
          last_token_usage?: { total_tokens?: unknown };
          model_context_window?: unknown;
        } | null;
      };
    } | null;
    if (e?.type !== "event_msg") continue;
    const p = e.payload;
    if (p?.type === "token_count") {
      const t = p.info?.last_token_usage?.total_tokens;
      if (typeof t === "number" && Number.isFinite(t)) {
        tokens = t;
        const w = p.info?.model_context_window;
        window = typeof w === "number" && Number.isFinite(w) && w > 0 ? w : undefined;
      }
    } else if (p?.type === "task_complete" && typeof p.turn_id === "string") {
      found = {
        turnId: p.turn_id,
        contextTokens: tokens,
        ...(window !== undefined ? { contextWindow: window } : {}),
      };
    }
  }
  return found;
}
