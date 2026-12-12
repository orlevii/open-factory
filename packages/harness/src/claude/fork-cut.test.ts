import { readFileSync } from "node:fs";
import { describe, expect, test } from "vitest";
import { checkForkedSession, claudeProjectDirName, cutClaudeSession } from "./fork-cut.ts";

// Hand-built session files in the CLI's session JSONL shape: one assistant line per content block, each with its own
// uuid, and the queue-operation / last-prompt / cost-state bookkeeping lines. The cost-state and mid-turn envelope lines
// have the shapes of a live recording (B2 Task 6, CLI 2.1.331 and 2.1.340), and so does branch-clean: `--fork-session`
// rewrites every copied line's sessionId to the branch's own and keeps the uuids. Turn 1 of each is complete; its
// final assistant line is the anchor the runtime recorded as `end_entry_id`.
const fixture = (name: string) =>
  readFileSync(new URL(`./__fixtures__/fork/${name}.jsonl`, import.meta.url), "utf8");
const ANCHOR = {
  idle: "00001d1e-0000-4000-8000-000000000004",
  toolLoop: "00007001-0000-4000-8000-000000000004",
  envelope: "0000e5e1-0000-4000-8000-000000000004",
};
type Line = {
  type: string;
  uuid?: string;
  message?: { content?: unknown };
  attachment?: { type?: string; prompt?: string };
};
const parse = (jsonl: string): Line[] =>
  jsonl
    .split("\n")
    .filter((l) => l.trim())
    .map((l) => JSON.parse(l));
function cut(jsonl: string, anchor: string) {
  const r = cutClaudeSession(jsonl, anchor);
  if ("error" in r) throw new Error(r.error);
  return r;
}

describe("cutClaudeSession", () => {
  test("an idle session is kept up to the anchor, without trailing bookkeeping", () => {
    const src = fixture("idle");
    const { lines } = cut(src, ANCHOR.idle);
    const kept = parse(lines);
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

  test("a mid-turn session is cut at the anchor: nothing of the in-flight turn is kept", () => {
    const src = fixture("midturn-tool-loop");
    const { lines } = cut(src, ANCHOR.toolLoop);
    const kept = parse(lines);
    expect(kept.at(-1)?.uuid).toBe(ANCHOR.toolLoop);
    expect(src.startsWith(lines)).toBe(true);
    // The in-flight turn's prompt, calls and results are all after the anchor.
    expect(lines).not.toContain("Now run the tests.");
    expect(lines).not.toContain("toolu_fixture_0002");
    expect(lines).not.toContain("toolu_fixture_0003");
    const all = parse(src);
    const at = all.findIndex((l) => l.uuid === ANCHOR.toolLoop);
    expect(kept).toEqual(all.slice(0, at + 1));
  });

  test("an envelope written mid-turn after the anchor is not kept", () => {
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
    const { lines } = cut(src, ANCHOR.envelope);
    expect(parse(lines).at(-1)?.uuid).toBe(ANCHOR.envelope);
    expect(lines).not.toContain("Stop, use the staging config instead.");
    expect(lines).not.toContain("m-0003");
    // Turn 1's own envelope is kept: it is before the anchor.
    expect(lines).toContain("Count the files in the work dir.");
  });

  test("an anchor that isn't in the file gives anchor_missing", () => {
    expect(cutClaudeSession(fixture("idle"), "not-a-uuid-in-this-file")).toEqual({
      error: "anchor_missing",
    });
    expect(cutClaudeSession("", ANCHOR.idle)).toEqual({ error: "anchor_missing" });
    // Another session's anchor is not this one's.
    expect(cutClaudeSession(fixture("idle"), ANCHOR.toolLoop)).toEqual({
      error: "anchor_missing",
    });
  });

  test("an anchor on an unanswered tool call fails", () => {
    const src = fixture("midturn-tool-loop");
    // The in-flight turn's last line is a tool call whose result never came: resuming there would send a dangling call.
    expect(cutClaudeSession(src, "00007001-0000-4000-8000-000000000009")).toEqual({
      error: "anchor_unanswered_tool",
    });
    // A call answered only after the cut is unanswered in the copy too.
    expect(cutClaudeSession(src, "00007001-0000-4000-8000-000000000002")).toEqual({
      error: "anchor_unanswered_tool",
    });
    // Parallel calls on the anchor fail it; a text line after their results is a fine anchor.
    const line = (o: object) => JSON.stringify(o);
    const use = (id: string) => ({ type: "tool_use", id, name: "Bash", input: {} });
    const result = (id: string) => ({ type: "tool_result", tool_use_id: id, content: "ok" });
    const jsonl = [
      line({ type: "user", uuid: "u0", message: { content: "go" } }),
      line({ type: "assistant", uuid: "a1", message: { content: [use("t-1"), use("t-2")] } }),
      line({ type: "user", uuid: "u1", message: { content: [result("t-1"), result("t-2")] } }),
      line({
        type: "assistant",
        uuid: "a2",
        message: { content: [{ type: "text", text: "done" }] },
      }),
    ].join("\n");
    expect(cutClaudeSession(jsonl, "a1")).toEqual({ error: "anchor_unanswered_tool" });
    expect("error" in cutClaudeSession(jsonl, "a2")).toBe(false);
  });

  test("contextTokens sums input, cache read and cache creation of the anchor line", () => {
    // The anchor's usage: input 5, cache creation 230, cache read 15300 (output 9 is not context).
    expect(cut(fixture("idle"), ANCHOR.idle).contextTokens).toBe(5 + 230 + 15300);
    expect(cut(fixture("midturn-tool-loop"), ANCHOR.toolLoop).contextTokens).toBe(15535);
  });

  test("a line before the anchor is kept verbatim, and a missing usage field counts as 0", () => {
    const line = (o: object) => JSON.stringify(o);
    const jsonl = [
      line({ type: "user", uuid: "u1", message: { role: "user", content: "hi" } }),
      "not json, kept verbatim",
      line({
        type: "assistant",
        uuid: "a1",
        message: { usage: { input_tokens: 1, cache_read_input_tokens: 2 } },
      }),
      line({ type: "last-prompt", leafUuid: "a1" }),
    ].join("\n");
    const r = cut(jsonl, "a1");
    expect(r.lines.split("\n").filter(Boolean)).toHaveLength(3);
    expect(r.lines).toContain("not json, kept verbatim");
    // A missing usage field counts as 0.
    expect(r.contextTokens).toBe(3);
  });

  test("the window is the anchor model's from the last cost-state before the cut; none without one", () => {
    const line = (o: object) => JSON.stringify(o);
    const cost = (windows: Record<string, number>) =>
      line({
        type: "cost-state",
        modelUsage: Object.fromEntries(
          Object.entries(windows).map(([m, w]) => [m, { inputTokens: 1, contextWindow: w }]),
        ),
      });
    const turn = (n: number) => [
      line({ type: "user", uuid: `u${n}`, message: { content: "go" } }),
      line({ type: "assistant", uuid: `a${n}`, message: { model: "claude-opus-5-5" } }),
    ];
    const jsonl = [
      ...turn(1),
      cost({ "claude-opus-5-5": 200_000 }),
      ...turn(2),
      cost({ "claude-haiku-5-5": 200_000, "claude-opus-5-5": 1_000_000 }),
      ...turn(3),
      // After the cut: never read.
      cost({ "claude-opus-5-5": 50_000 }),
    ].join("\n");
    expect(cut(jsonl, "a3").contextWindow).toBe(1_000_000);
    expect(cut(jsonl, "a2").contextWindow).toBe(200_000);
    // No cost-state before the cut (the CLI writes one only at exit), or none naming the anchor's model.
    expect(cut(jsonl, "a1")).not.toHaveProperty("contextWindow");
    expect(
      cut(
        turn(1)
          .concat(cost({ "claude-haiku-5-5": 200_000 }), turn(2))
          .join("\n"),
        "a2",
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
