import { readFileSync } from "node:fs";
import { describe, expect, test } from "vitest";
import { checkForkedSession, claudeProjectDirName, cutClaudeSession } from "./fork-cut.ts";

// Hand-built session files in the CLI's session JSONL shape: one assistant line per content block, each with its own
// uuid, and the queue-operation / last-prompt / cost-state bookkeeping lines. The cost-state and mid-turn envelope lines
// have the shapes of a live recording (B2 Task 6, CLI 2.1.331 and 2.1.340), and so does branch-clean: `--fork-session`
// rewrites every copied line's sessionId to the branch's own and keeps the uuids. Turn 1 of each is complete: its
// final assistant line (`stop_reason: "end_turn"`) is the last clean point.
// `compacted` is a real CLI 2.1.340 session (haiku, scrubbed: request lines dropped, attachments reduced to their type):
// two turns, a manual `/compact` (boundary, summary, the command's echo), a turn, and a turn of a resumed process.
const fixture = (name: string) =>
  readFileSync(new URL(`./__fixtures__/fork/${name}.jsonl`, import.meta.url), "utf8");
const ANCHOR = {
  idle: "00001d1e-0000-4000-8000-000000000004",
  toolLoop: "00007001-0000-4000-8000-000000000004",
  envelope: "0000e5e1-0000-4000-8000-000000000004",
};
const COMPACTED = {
  beforeCompact: "dcb7846d-e1f0-426f-9ec7-592b0000f876",
  boundary: "a7de3877-6417-4c33-9a37-ea8a6d2c86af",
  summary: "330baeb3-6314-4d2b-8a85-4a22f15252ac",
  lastTurn: "28ebac20-b572-4244-9cf4-7df981e0c54d",
  /** The `/compact`'s `postTokens`: the context right after the compaction. */
  postTokens: 3058,
};
type Line = {
  type: string;
  subtype?: string;
  uuid?: string;
  message?: { content?: unknown };
  attachment?: { type?: string; prompt?: string };
  compactMetadata?: { trigger?: string };
};
const parse = (jsonl: string): Line[] =>
  jsonl
    .split("\n")
    .filter((l) => l.trim())
    .map((l) => JSON.parse(l));
function cut(jsonl: string) {
  const r = cutClaudeSession(jsonl);
  if ("error" in r) throw new Error(r.error);
  return r;
}
const line = (o: object) => JSON.stringify(o);
const use = (id: string) => ({ type: "tool_use", id, name: "Bash", input: {} });
const result = (id: string) => ({ type: "tool_result", tool_use_id: id, content: "ok" });
const said = (uuid: string, extra: object = {}) =>
  line({
    type: "assistant",
    uuid,
    message: { content: [{ type: "text", text: "done" }], stop_reason: "end_turn" },
    ...extra,
  });
/** A turn of the source still running when the fork is cut: its prompt and a tool call with no result yet. */
const inFlight = [
  line({ type: "user", uuid: "f-u1", message: { content: "Start a session for the pricing." } }),
  line({
    type: "assistant",
    uuid: "f-a1",
    message: { content: [use("toolu_inflight")], stop_reason: "tool_use" },
  }),
];
/** The compacted fixture up to the first prompt after its `/compact` (the compaction and its echo kept), then `rest`. */
function rightAfterCompact(rest: string[], o: { trigger?: string } = {}) {
  const lines = fixture("compacted")
    .split("\n")
    .filter((l) => l.trim());
  const summaryAt = lines.findIndex((l) => JSON.parse(l).uuid === COMPACTED.summary);
  const nextPrompt = lines.findIndex((l, i) => {
    const x = JSON.parse(l) as Line & { isMeta?: boolean };
    return (
      i > summaryAt && typeof x.message?.content === "string" && !x.isMeta && !l.includes("command")
    );
  });
  const kept = lines.slice(0, nextPrompt);
  const withTrigger = o.trigger
    ? kept.map((l) => {
        const x = JSON.parse(l) as Line;
        if (x.subtype !== "compact_boundary") return l;
        return line({ ...x, compactMetadata: { ...x.compactMetadata, trigger: o.trigger } });
      })
    : kept;
  return [...withTrigger, ...rest].join("\n");
}

describe("cutClaudeSession", () => {
  test("an idle session is cut at its last finished turn, without the trailing bookkeeping", () => {
    const src = fixture("idle");
    const { lines, anchor } = cut(src);
    const kept = parse(lines);
    expect(anchor).toBe(ANCHOR.idle);
    expect(kept.at(-1)).toMatchObject({ type: "assistant", uuid: ANCHOR.idle });
    // The source ends with last-prompt and cost-state after the anchor: neither is kept.
    expect(
      parse(src)
        .slice(-2)
        .map((l) => l.type),
    ).toEqual(["last-prompt", "cost-state"]);
    expect(kept.map((l) => l.type)).not.toContain("cost-state");
    // Lines are copied byte for byte, as a prefix of the source, newline-terminated.
    expect(src.startsWith(lines)).toBe(true);
    expect(lines.endsWith("\n")).toBe(true);
    expect(kept).toHaveLength(parse(src).length - 2);
  });

  test("a mid-turn session is cut at the last finished turn: nothing of the in-flight turn is kept", () => {
    const src = fixture("midturn-tool-loop");
    const { lines, anchor } = cut(src);
    expect(anchor).toBe(ANCHOR.toolLoop);
    const kept = parse(lines);
    expect(src.startsWith(lines)).toBe(true);
    // The in-flight turn's prompt, its text line (stop_reason tool_use), calls and results are all after the cut.
    expect(lines).not.toContain("Now run the tests.");
    expect(lines).not.toContain("toolu_fixture_0002");
    expect(lines).not.toContain("toolu_fixture_0003");
    const all = parse(src);
    const at = all.findIndex((l) => l.uuid === ANCHOR.toolLoop);
    expect(kept).toEqual(all.slice(0, at + 1));
  });

  test("an envelope written mid-turn after the last finished turn is not kept", () => {
    const src = fixture("midturn-envelope");
    // The CLI absorbs a message written mid-turn into the running turn: a queue-operation enqueue, then, after the
    // next tool result, a queued_command attachment (with its own uuid) and a queue-operation remove.
    expect(
      parse(src).some(
        (l) =>
          l.type === "attachment" &&
          l.attachment?.type === "queued_command" &&
          !!l.attachment.prompt?.includes("Stop, use the staging config instead."),
      ),
    ).toBe(true);
    const { lines, anchor } = cut(src);
    expect(anchor).toBe(ANCHOR.envelope);
    expect(lines).not.toContain("Stop, use the staging config instead.");
    expect(lines).not.toContain("m-0003");
    // Turn 1's own envelope is kept: it is before the cut.
    expect(lines).toContain("Count the files in the work dir.");
  });

  test("a file with no finished turn has no clean point", () => {
    expect(cutClaudeSession("")).toEqual({ error: "no_clean_point" });
    expect(cutClaudeSession(inFlight.join("\n"))).toEqual({ error: "no_clean_point" });
    // An assistant line that isn't the end of a turn (its message goes on to a tool call) isn't one either.
    const unfinished = line({
      type: "assistant",
      uuid: "a1",
      message: { content: [{ type: "text", text: "Let me look." }], stop_reason: "tool_use" },
    });
    expect(cutClaudeSession(unfinished)).toEqual({ error: "no_clean_point" });
  });

  test("a finished line with a tool call still open is not a clean point: the cut is the turn before", () => {
    // Parallel calls whose results haven't all come: a text line ending a turn can't sit after an open call.
    const jsonl = [
      line({ type: "user", uuid: "u0", message: { content: "go" } }),
      said("a0"),
      line({ type: "user", uuid: "u1", message: { content: "again" } }),
      line({ type: "assistant", uuid: "a1", message: { content: [use("t-1"), use("t-2")] } }),
      line({ type: "user", uuid: "u2", message: { content: [result("t-1")] } }),
      said("a2"),
    ];
    expect(cut(jsonl.join("\n")).anchor).toBe("a0");
    // Once every call has its result, the finished line is the cut.
    const answered = [
      ...jsonl.slice(0, 5),
      line({ type: "user", uuid: "u3", message: { content: [result("t-2")] } }),
      said("a3"),
    ];
    expect(cut(answered.join("\n")).anchor).toBe("a3");
  });

  test("a call an interrupted turn left without a result doesn't block the next turn's cut", () => {
    const jsonl = [
      line({ type: "user", uuid: "u0", message: { content: "go" } }),
      line({ type: "assistant", uuid: "a0", message: { content: [use("t-cut")] } }),
      line({ type: "user", uuid: "u1", message: { content: "Never mind, do this instead." } }),
      said("a1"),
    ];
    expect(cut(jsonl.join("\n")).anchor).toBe("a1");
  });

  test("a subagent's line and a synthetic line are never the cut", () => {
    const jsonl = [
      line({ type: "user", uuid: "u0", message: { content: "go" } }),
      said("a0"),
      said("side", { isSidechain: true }),
      line({
        type: "assistant",
        uuid: "synthetic",
        message: {
          model: "<synthetic>",
          content: [{ type: "text", text: "No response requested." }],
          stop_reason: "end_turn",
        },
      }),
    ];
    expect(cut(jsonl.join("\n")).anchor).toBe("a0");
  });

  test("right after a manual compact, the cut ends at the compaction's summary: the boundary is kept, the in-flight turn isn't", () => {
    // B3 bug: the compact turn records no anchor, so a cut at the last recorded turn fell before the compaction.
    const src = rightAfterCompact(inFlight);
    const { lines, anchor, contextTokens } = cut(src);
    expect(anchor).toBe(COMPACTED.summary);
    const kept = parse(lines);
    expect(kept.at(-1)?.uuid).toBe(COMPACTED.summary);
    expect(kept.map((l) => l.uuid)).toContain(COMPACTED.boundary);
    expect(src.startsWith(lines)).toBe(true);
    expect(lines).not.toContain("toolu_inflight");
    // The context is the compaction's size after it, not the turn before it.
    expect(contextTokens).toBe(COMPACTED.postTokens);
  });

  test("a turn finished after the compact is the cut", () => {
    const { anchor, lines } = cut(fixture("compacted"));
    expect(anchor).toBe(COMPACTED.lastTurn);
    expect(parse(lines).at(-1)?.uuid).toBe(COMPACTED.lastTurn);
  });

  test("an automatic compaction is not a clean point: it can carry the turn it ran in", () => {
    const { anchor } = cut(rightAfterCompact(inFlight, { trigger: "auto" }));
    expect(anchor).toBe(COMPACTED.beforeCompact);
  });

  test("contextTokens sums input, cache read and cache creation of the cut's line", () => {
    // The anchor's usage: input 5, cache creation 230, cache read 15300 (output 9 is not context).
    expect(cut(fixture("idle")).contextTokens).toBe(5 + 230 + 15300);
    expect(cut(fixture("midturn-tool-loop")).contextTokens).toBe(15535);
  });

  test("a line before the cut is kept verbatim, and a missing usage field counts as 0", () => {
    const jsonl = [
      line({ type: "user", uuid: "u1", message: { role: "user", content: "hi" } }),
      "not json, kept verbatim",
      line({
        type: "assistant",
        uuid: "a1",
        message: {
          usage: { input_tokens: 1, cache_read_input_tokens: 2 },
          stop_reason: "end_turn",
        },
      }),
      line({ type: "last-prompt", leafUuid: "a1" }),
    ].join("\n");
    const r = cut(jsonl);
    expect(r.lines.split("\n").filter(Boolean)).toHaveLength(3);
    expect(r.lines).toContain("not json, kept verbatim");
    // A missing usage field counts as 0.
    expect(r.contextTokens).toBe(3);
  });

  test("the window is the cut model's from the last cost-state before the cut; none without one", () => {
    const cost = (windows: Record<string, number>) =>
      line({
        type: "cost-state",
        modelUsage: Object.fromEntries(
          Object.entries(windows).map(([m, w]) => [m, { inputTokens: 1, contextWindow: w }]),
        ),
      });
    const turn = (n: number) => [
      line({ type: "user", uuid: `u${n}`, message: { content: "go" } }),
      line({
        type: "assistant",
        uuid: `a${n}`,
        message: { model: "claude-opus-5-5", stop_reason: "end_turn" },
      }),
    ];
    const upTo = (n: number, costs: string[]) =>
      [...turn(1), costs[0], ...turn(2), costs[1], ...turn(3), costs[2]].slice(0, n).join("\n");
    const costs = [
      cost({ "claude-opus-5-5": 200_000 }),
      cost({ "claude-haiku-5-5": 200_000, "claude-opus-5-5": 1_000_000 }),
      // After the last turn: the cut ends before it, so it is never read.
      cost({ "claude-opus-5-5": 50_000 }),
    ];
    expect(cut(upTo(9, costs)).contextWindow).toBe(1_000_000);
    expect(cut(upTo(5, costs)).contextWindow).toBe(200_000);
    // No cost-state before the cut (the CLI writes one only at exit), or none naming the cut's model.
    expect(cut(upTo(2, costs))).not.toHaveProperty("contextWindow");
    expect(
      cut(
        turn(1)
          .concat(cost({ "claude-haiku-5-5": 200_000 }), turn(2))
          .join("\n"),
      ),
    ).not.toHaveProperty("contextWindow");
  });
});

test("a session's project folder is its cwd with every non-alphanumeric character as -", () => {
  // As the pinned CLI names them (seen in a real config dir).
  expect(
    claudeProjectDirName("/home/ubuntu/projects/agent-fs/.claude/worktrees/ci-arm64-build-once"),
  ).toBe("-home-ubuntu-projects-agent-fs--claude-worktrees-ci-arm64-build-once");
});

describe("checkForkedSession", () => {
  // A branch's own session file: the copy up to the anchor (the source's session id), then the branch's first turn.
  const OWN = "b7a10000-0000-4000-8000-00000000b001";

  test("a branch session whose entries after the anchor are all its own is clean", () => {
    expect(checkForkedSession(fixture("branch-clean"), ANCHOR.idle, OWN)).toBe("clean");
  });

  test("an entry of another session after the anchor, before the branch's own first prompt, is foreign", () => {
    expect(checkForkedSession(fixture("branch-foreign"), ANCHOR.idle, OWN)).toBe("foreign");
  });

  test("after the branch's own first prompt, another session id (a subagent's) is its own", () => {
    const line = (o: object) => JSON.stringify(o);
    const jsonl = [
      line({ type: "assistant", uuid: "a1", sessionId: "parent" }),
      line({ type: "user", uuid: "b1", sessionId: OWN }),
      line({ type: "assistant", uuid: "s1", sessionId: "sub", isSidechain: true }),
      "",
    ].join("\n");
    expect(checkForkedSession(jsonl, "a1", OWN)).toBe("clean");
  });

  test("an entry the parent wrote after the anchor is foreign, even with the branch's session id (D61)", () => {
    // The CLI rewrote the carried line's sessionId to the branch's own: only its uuid gives it away.
    const branch = fixture("branch-foreign-rewritten");
    expect(checkForkedSession(branch, ANCHOR.idle, OWN)).toBe("clean"); // the sessionId rule alone misses it
    expect(checkForkedSession(branch, ANCHOR.idle, OWN, fixture("parent-after"))).toBe("foreign");
  });

  test("the parent's entries up to the anchor, and the branch's own after it, pass the uuid check", () => {
    expect(
      checkForkedSession(fixture("branch-clean"), ANCHOR.idle, OWN, fixture("parent-after")),
    ).toBe("clean");
    // Later in the branch's file too: a parent uuid after the branch's own first prompt is still foreign.
    const line = (o: object) => JSON.stringify(o);
    const parent = [line({ uuid: "a1" }), line({ uuid: "p2" }), ""].join("\n");
    const jsonl = [
      line({ type: "assistant", uuid: "a1", sessionId: "parent" }),
      line({ type: "user", uuid: "b1", sessionId: OWN }),
      line({ type: "assistant", uuid: "p2", sessionId: OWN }),
      "",
    ].join("\n");
    expect(checkForkedSession(jsonl, "a1", OWN, parent)).toBe("foreign");
  });

  test("a file without the anchor can't be checked", () => {
    expect(checkForkedSession(fixture("branch-clean"), "not-here", OWN)).toBe("unverifiable");
    expect(checkForkedSession("", ANCHOR.idle, OWN)).toBe("unverifiable");
  });
});
