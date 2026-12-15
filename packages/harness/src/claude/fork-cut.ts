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

export type ForkCut =
  | { lines: string; anchor: string; contextTokens: number; contextWindow?: number }
  | { error: "no_clean_point" };

/**
 * Spec §7.5: the source session JSONL cut at its last clean point, found in the file itself (never by a stored entry
 * id: a manual compact's turn records none, so a stored id falls before the compaction). A clean point is the last
 * main-thread line that is either
 * - a finished turn: a non-synthetic assistant line with `stop_reason: "end_turn"` and no tool call still open in its
 *   turn (an in-flight turn has no such line yet, so the source's running turn is never carried); or
 * - a manual compaction's summary (`isCompactSummary` after a `compact_boundary` whose trigger is `manual`): `/compact`
 *   runs between turns, and the CLI itself resumes from there. An automatic compaction can run inside a turn and carry
 *   it, so its summary is not a clean point.
 * Lines up to and including the clean point are copied verbatim (blank lines dropped); the trailing bookkeeping
 * (`queue-operation`, `last-prompt`, `cost-state`, ...) after it is dropped. `anchor` is the clean point's `uuid`.
 * `contextTokens` is the prompt size there: a turn's input, cache read and cache creation tokens, or a compaction's
 * `postTokens`. `contextWindow` (B3 Q91) is the cut model's `contextWindow` in the last `cost-state` line before the
 * cut, when there is one (the CLI writes `cost-state` only at process exit, so it is often absent).
 */
export function cutClaudeSession(jsonl: string): ForkCut {
  const lines = jsonl.split("\n").filter((l) => l.trim());
  let found: { at: number; anchor: string; contextTokens: number; model?: unknown } | undefined;
  let open = new Set<unknown>();
  let manualCompaction: Json | undefined;
  lines.forEach((raw, at) => {
    const o = parse(raw);
    if (!o || o.isSidechain === true) return;
    if (o.type === "system" && o.subtype === "compact_boundary") {
      manualCompaction = o.compactMetadata?.trigger === "manual" ? o : undefined;
      open = new Set(); // the calls before it are summarised, not resumed
      return;
    }
    if (o.type === "user") {
      if (o.isCompactSummary === true && manualCompaction && typeof o.uuid === "string")
        found = {
          at,
          anchor: o.uuid,
          contextTokens: num(manualCompaction.compactMetadata?.postTokens),
        };
      // A person's or Brownie's prompt starts a new turn: a call the last one left open (an interrupt) isn't this one's.
      if (typeof o.message?.content === "string" && o.isMeta !== true) open = new Set();
      for (const b of blocks(o)) if (b.type === "tool_result") open.delete(b.tool_use_id);
      return;
    }
    if (o.type !== "assistant" || o.message?.model === "<synthetic>") return;
    const calls = blocks(o).filter((b) => b.type === "tool_use");
    for (const b of calls) open.add(b.id);
    if (
      o.message?.stop_reason !== "end_turn" ||
      calls.length ||
      open.size ||
      typeof o.uuid !== "string"
    )
      return;
    const u = o.message?.usage ?? {};
    found = {
      at,
      anchor: o.uuid,
      contextTokens:
        num(u.input_tokens) + num(u.cache_read_input_tokens) + num(u.cache_creation_input_tokens),
      model: o.message?.model,
    };
  });
  if (!found) return { error: "no_clean_point" };
  const kept = lines.slice(0, found.at + 1);
  const cost = kept.map(parse).findLast((o) => o?.type === "cost-state");
  const model = found.model;
  const window = typeof model === "string" ? num(cost?.modelUsage?.[model]?.contextWindow) : 0;
  return {
    lines: kept.map((l) => `${l}\n`).join(""),
    anchor: found.anchor,
    contextTokens: found.contextTokens,
    ...(window > 0 ? { contextWindow: window } : {}),
  };
}

/** What the §7.5 step 5 check found in a session's own harness session file. */
export type ForkCheck = "clean" | "foreign" | "unverifiable";

/**
 * Spec §7.5 step 5: a session's own harness session JSONL after its first turn holds, after the anchor (the snapshot's last
 * entry), nothing but its own harness session: each entry carries `sessionId`, or comes after the session's own first user
 * entry (a subagent's sidechain may carry another id). An entry of another session before that is `foreign`: the
 * fork carried the source's in-flight turn. No anchor in the file is `unverifiable` (nothing to check against).
 *
 * D61: the sessionId rule alone can't see a carried line whose `sessionId` the CLI rewrote, so `sourceJsonl` (the
 * source's own session file, read once) is compared too: no entry anywhere after the anchor in the session's file may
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
  let own = false; // past the session's own first prompt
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
    if (o?.type === "user") own = true; // the session's own first prompt: its session ids are its own from here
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
