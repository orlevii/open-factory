// biome-ignore lint/suspicious/noExplicitAny: session JSONL lines are parsed JSON from another program
type Json = Record<string, any>;

const parse = (line: string): Json | undefined => {
  try {
    const o: unknown = JSON.parse(line);
    return o && typeof o === "object" ? (o as Json) : undefined;
  } catch {
    return undefined;
  }
};
const blocks = (o: Json | undefined): Json[] => {
  const c = o?.message?.content;
  return Array.isArray(c) ? c.filter((b): b is Json => !!b && typeof b === "object") : [];
};
const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : 0);

/**
 * The folder Claude Code keeps a session started in `cwd` in, under `<config dir>/projects/`: the path with every
 * character other than a letter or digit as `-` (`/home/u/.claude/x` is `-home-u--claude-x`; checked against the
 * pinned CLI's own session folders).
 */
export const claudeProjectDirName = (cwd: string): string => cwd.replace(/[^a-zA-Z0-9]/g, "-");

export type ForkCutError = "anchor_missing" | "anchor_unanswered_tool";
export type ForkCut =
  | { lines: string; contextTokens: number; contextWindow?: number }
  | { error: ForkCutError };

/**
 * Spec §7.5: the source session JSONL at its last completed turn. Keeps the lines up to and including the one whose
 * `uuid` is the recorded `end_entry_id` (the turn's last assistant entry). The trailing bookkeeping (`queue-operation`,
 * `api-request-route`, `atis-latch`, `cost-state`, `last-prompt`) has no uuid and comes after the anchor, so ending at
 * the anchor drops it. Lines are copied verbatim (blank lines dropped). No anchor line is `anchor_missing`: there is no
 * fallback rule. An anchor whose content holds a tool call with no result before the cut is `anchor_unanswered_tool`
 * (Q89): the copy would resume on a dangling call. `contextTokens` is the anchor's prompt size: its input, cache read
 * and cache creation tokens. `contextWindow` (B3 Q91) is the anchor model's `contextWindow` in the last `cost-state`
 * line before the cut, when there is one: the CLI writes `cost-state` only at process exit, so it is often absent.
 */
export function cutClaudeSession(jsonl: string, endEntryId: string): ForkCut {
  const kept: string[] = [];
  const answered = new Set<unknown>();
  let anchor: Json | undefined;
  let cost: Json | undefined;
  for (const raw of jsonl.split("\n")) {
    if (!raw.trim()) continue;
    const o = parse(raw);
    kept.push(raw);
    if (o?.type === "cost-state") cost = o;
    if (o?.uuid === endEntryId) {
      anchor = o;
      break;
    }
    for (const b of blocks(o)) if (b.type === "tool_result") answered.add(b.tool_use_id);
  }
  if (!anchor) return { error: "anchor_missing" };
  if (blocks(anchor).some((b) => b.type === "tool_use" && !answered.has(b.id)))
    return { error: "anchor_unanswered_tool" };
  const u = anchor.message?.usage ?? {};
  const model: unknown = anchor.message?.model;
  const window = typeof model === "string" ? num(cost?.modelUsage?.[model]?.contextWindow) : 0;
  return {
    lines: kept.map((l) => `${l}\n`).join(""),
    contextTokens:
      num(u.input_tokens) + num(u.cache_read_input_tokens) + num(u.cache_creation_input_tokens),
    ...(window > 0 ? { contextWindow: window } : {}),
  };
}

/** What the §7.5 step 5 check found in a branch's own session file. */
export type ForkCheck = "clean" | "foreign" | "unverifiable";

/**
 * Spec §7.5 step 5: a branch's own session JSONL after its first turn holds, after the anchor (the snapshot's last
 * entry), nothing but its own session: each entry carries `sessionId`, or comes after the branch's own first user
 * entry (a subagent's sidechain may carry another id). An entry of another session before that is `foreign`: the
 * fork carried the source's in-flight turn. No anchor in the file is `unverifiable` (nothing to check against).
 *
 * D61: the sessionId rule alone can't see a carried line whose `sessionId` the CLI rewrote, so `sourceJsonl` (the
 * source's own session file, read once) is compared too: no entry anywhere after the anchor in the branch's file may
 * have a `uuid` the source wrote after the anchor. A source file without the anchor gives no uuids to compare.
 */
export function checkForkedSession(
  jsonl: string,
  anchor: string,
  sessionId: string,
  sourceJsonl?: string,
): ForkCheck {
  const sourceAfter = uuidsAfter(sourceJsonl ?? "", anchor);
  let after = false;
  let own = false; // past the branch's own first prompt
  for (const raw of jsonl.split("\n")) {
    if (!raw.trim()) continue;
    const o = parse(raw);
    if (!after) {
      after = o?.uuid === anchor;
      continue;
    }
    if (typeof o?.uuid === "string" && sourceAfter.has(o.uuid)) return "foreign";
    if (own) continue;
    const sid: unknown = o?.sessionId;
    if (sid === undefined) continue; // can't be attributed: no session's entry
    if (sid !== sessionId) return "foreign";
    if (o?.type === "user") own = true; // the branch's own first prompt: its session ids are its own from here
  }
  return after ? "clean" : "unverifiable";
}

/** The `uuid`s of the entries after the one whose `uuid` is `anchor`; none when it isn't there. */
function uuidsAfter(jsonl: string, anchor: string): Set<string> {
  const out = new Set<string>();
  let after = false;
  for (const raw of jsonl.split("\n")) {
    if (!raw.trim()) continue;
    const uuid: unknown = parse(raw)?.uuid;
    if (!after) after = uuid === anchor;
    else if (typeof uuid === "string") out.add(uuid);
  }
  return out;
}
