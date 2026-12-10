import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import {
  anyEventSchema,
  type HarnessEvent,
  type Hunk,
  toolDetailSchema,
} from "@open-factory/shared";
import { describe, expect, test } from "vitest";
import type { LiveEvent } from "../live.ts";
import { FIXTURES_DIR, fixtureNames, readFixture } from "../test-fixtures.ts";
import {
  createMapperState,
  flushMapper,
  type MapperState,
  mapLine,
  markInputPending,
} from "./mapper.ts";
import { claudeDetail } from "./ops.ts";

/** Maps a whole fixture. `manualCompactAt` lists 1-based line numbers before which the driver would
 *  have written `/compact` (so the mapper knows a following compaction failure is manual). */
function mapFixture(name: string, opts: { resumed?: boolean; manualCompactAt?: number[] } = {}) {
  const unmapped: string[] = [];
  const state = createMapperState({
    resumed: opts.resumed ?? false,
    onUnmapped: (k) => unmapped.push(k),
  });
  const events: HarnessEvent[] = [];
  const live: LiveEvent[] = [];
  readFixture(name).forEach((line, i) => {
    if (opts.manualCompactAt?.includes(i + 1)) state.manualCompactPending = true;
    const out = mapLine(line, state);
    events.push(...out.events);
    live.push(...out.live);
  });
  events.push(...flushMapper(state));
  // `rate_limit_status` is not a timeline event and shows up wherever the CLI interleaves one: sequences ignore it.
  const types = events.map((e) => e.type).filter((t) => t !== "rate_limit_status");
  return { events, live, unmapped, types };
}
/** The persisted events of one line. */
const mapEvents = (line: unknown, s: MapperState) => mapLine(line, s).events;
const ofType = <T extends HarnessEvent["type"]>(evs: HarnessEvent[], t: T) =>
  evs.filter((e): e is Extract<HarnessEvent, { type: T }> => e.type === t);

describe("every fixture", () => {
  test.each(fixtureNames())("%s: valid events, nothing unmapped, no thinking", (name) => {
    const { events, unmapped } = mapFixture(name, { resumed: name.includes("resume") });
    for (const e of events) expect(anyEventSchema.safeParse(e).success).toBe(true);
    expect(unmapped).toEqual([]);
    // session_started at most once per process although system/init repeats every turn
    expect(ofType(events, "session_started").length).toBeLessThanOrEqual(1);
    // one turn_started per system/init
    const inits = readFixture(name).filter(
      (l) => (l as { subtype?: string }).subtype === "init",
    ).length;
    expect(ofType(events, "turn_started")).toHaveLength(inits);
  });

  // Recorded without --include-partial-messages: live events come only from the system lines
  // that were once dropped (thinking_tokens, task_progress).
  test.each(fixtureNames())("%s: no stream_event lines, live only from system lines", (name) => {
    expect(readFixture(name).some((l) => (l as { type?: string }).type === "stream_event")).toBe(
      false,
    );
    for (const l of mapFixture(name).live)
      expect(["thinking_start", "subagent_progress"]).toContain(l.type);
  });
});

test("rate-limit-event-allowed: one plain turn; the allowed rate limit is a status, not a timeline event", () => {
  const { events, types } = mapFixture("rate-limit-event-allowed");
  expect(ofType(events, "rate_limit_status")).toHaveLength(1);
  expect(types).toEqual(["session_started", "turn_started", "assistant_text", "usage", "turn_end"]);
  expect(events[0]).toEqual({
    type: "session_started",
    sessionId: "9b0f104d-91be-45f5-9c3f-e762d832993b",
    model: "claude-haiku-5-5",
    cwd: "/spike/work/a",
    harness: "claude",
    harnessVersion: "2.1.327",
    mcpServers: [],
  });
  expect(events[2]).toEqual({
    type: "assistant_text",
    text: "pong",
    itemKey: expect.stringMatching(/^msg_.*:0$/),
  });
  expect(ofType(events, "usage")[0]).toMatchObject({
    model: "claude-haiku-5-5",
    outputTokens: 4,
    numTurns: 1,
  });
  expect(ofType(events, "usage")[0]?.costUsd).toBeCloseTo(0.0015537, 6);
  expect(ofType(events, "turn_end")[0]).toEqual({
    type: "turn_end",
    isError: false,
    terminalReason: "completed",
    numTurns: 1,
    endEntryId: "4a97840c-5bcc-4b76-b9e2-5cd7cc5185e3",
  });
});

test("a turn end records the last assistant entry's uuid as end_entry_id", () => {
  const s = createMapperState({ resumed: false });
  const asst = (uuid: string, extra: object = {}) => ({
    type: "assistant",
    uuid,
    message: {
      id: `msg_${uuid}`,
      model: "claude-haiku-5-5",
      content: [{ type: "text", text: "x" }],
    },
    ...extra,
  });
  const result = { type: "result", subtype: "success", is_error: false, num_turns: 1 };
  mapEvents({ type: "system", subtype: "init", session_id: "s", model: "m" }, s);
  mapEvents(asst("a-1"), s);
  mapEvents(asst("a-2"), s);
  // A subagent's line is never the anchor, nor is a synthetic message (the CLI's own, not the model's).
  mapEvents(asst("sub-1", { parent_tool_use_id: "toolu_task" }), s);
  mapEvents(
    {
      type: "assistant",
      uuid: "synthetic-1",
      message: {
        model: "<synthetic>",
        content: [{ type: "text", text: "No response requested." }],
      },
    },
    s,
  );
  // A user line after it (a tool result) doesn't move the anchor either.
  mapEvents(
    {
      type: "user",
      uuid: "u-1",
      message: { content: [{ type: "tool_result", tool_use_id: "t", content: "ok" }] },
    },
    s,
  );
  expect(ofType(mapEvents(result, s), "turn_end")[0]?.endEntryId).toBe("a-2");
  // Reset at the turn end: a turn with no assistant line (a zero-turn result) records no anchor.
  mapEvents({ type: "system", subtype: "init", session_id: "s", model: "m" }, s);
  const bare = ofType(mapEvents({ ...result, num_turns: 0 }, s), "turn_end")[0];
  expect(bare).toBeDefined();
  expect(bare).not.toHaveProperty("endEntryId");
  // A line without a uuid records none.
  mapEvents({ type: "system", subtype: "init", session_id: "s", model: "m" }, s);
  mapEvents({ ...asst("x"), uuid: undefined }, s);
  expect(ofType(mapEvents(result, s), "turn_end")[0]).not.toHaveProperty("endEntryId");
});

test("an interrupted turn records no anchor; the fork uses the turn before it", () => {
  const s = createMapperState({ resumed: false });
  const init = { type: "system", subtype: "init", session_id: "s", model: "m" };
  const asst = (uuid: string) => ({
    type: "assistant",
    uuid,
    message: {
      id: `msg_${uuid}`,
      model: "claude-haiku-5-5",
      content: [{ type: "text", text: "x" }],
    },
  });
  const turn = (uuid: string, result: object) => {
    mapEvents(init, s);
    mapEvents(asst(uuid), s);
    return ofType(mapEvents({ type: "result", num_turns: 1, ...result }, s), "turn_end")[0];
  };
  const ends = [
    turn("a-1", { subtype: "success", is_error: false, terminal_reason: "completed" }),
    // Interrupted mid-stream: an error result.
    turn("a-2", {
      subtype: "error_during_execution",
      is_error: true,
      terminal_reason: "aborted_streaming",
    }),
    // Interrupted at a tool boundary: the CLI can report it as a success with an aborted terminal reason.
    turn("a-3", { subtype: "success", is_error: false, terminal_reason: "aborted_tools" }),
    // Any other error result (an API error) is not a clean end either.
    turn("a-4", { subtype: "success", is_error: true, terminal_reason: "api_error" }),
  ];
  expect(ends.map((e) => e?.endEntryId)).toEqual(["a-1", undefined, undefined, undefined]);
  // The last turn end that has an anchor is the clean one before the interrupted ones.
  expect(ends.filter((e) => e?.endEntryId).at(-1)?.endEntryId).toBe("a-1");
  // The recorded interrupts agree: the aborted turn has none, the completed one after it has its own.
  for (const name of ["interrupt-then-message", "user-message-priority-now"]) {
    const got = ofType(mapFixture(name).events, "turn_end").map((e) => [
      e.terminalReason,
      e.endEntryId !== undefined,
    ]);
    expect(got).toEqual([
      ["aborted_tools", false],
      ["completed", true],
    ]);
  }
});

test("interrupt-then-message: interrupted turn is a turn_end error, not an error event", () => {
  const { events, types } = mapFixture("interrupt-then-message");
  expect(types).toEqual([
    "session_started",
    "turn_started",
    "tool_call",
    "tool_result",
    "usage",
    "turn_end",
    "turn_started",
    "assistant_text",
    "usage",
    "turn_end",
  ]);
  expect(ofType(events, "tool_call")[0]).toMatchObject({ name: "Bash" });
  expect(ofType(events, "turn_end")[0]).toMatchObject({
    isError: true,
    terminalReason: "aborted_tools",
  });
  expect(ofType(events, "error")).toEqual([]);
});

test("manual-compact: compact turn, summary attached, failure is manual, synthetic text dropped", () => {
  const { events, types } = mapFixture("manual-compact", { manualCompactAt: [5, 12] });
  expect(types.slice(5)).toEqual([
    "turn_started",
    "compacted",
    "usage",
    "turn_end", // successful /compact
    "compact_failed",
    "turn_started",
    "usage",
    "turn_end", // failing /compact
  ]);
  const c = ofType(events, "compacted")[0];
  expect(c).toMatchObject({ trigger: "manual", preTokens: 27545, postTokens: 15259 });
  expect(c?.summary).toMatch(/^This session is being continued/);
  expect(ofType(events, "turn_end").slice(1)).toEqual([
    { type: "turn_end", isError: false, command: "compact", numTurns: 0 },
    { type: "turn_end", isError: false, command: "compact", numTurns: 0 },
  ]);
  expect(ofType(events, "compact_failed")).toEqual([
    { type: "compact_failed", trigger: "manual", error: "Not enough messages to compact." },
  ]);
  expect(ofType(events, "assistant_text").map((e) => e.text)).toEqual(["OK"]);
});

test("auto-compaction: auto compacted events with summaries; too_few_groups is a quiet auto failure", () => {
  const { events } = mapFixture("auto-compaction");
  const compacted = ofType(events, "compacted");
  expect(compacted.length).toBe(4);
  expect(compacted[0]).toMatchObject({ trigger: "auto", preTokens: 129052, postTokens: 32412 });
  for (const c of compacted) expect(c.summary).toMatch(/^This session is being continued/);
  expect(ofType(events, "compact_failed").every((f) => f.trigger === "auto")).toBe(true);
  expect(ofType(events, "error")).toEqual([]);
});

test("error-refusal-and-failed-compaction: exactly one refusal error per turn", () => {
  const { events } = mapFixture("error-refusal-and-failed-compaction");
  const errors = ofType(events, "error");
  expect(errors).toHaveLength(4);
  expect(errors.every((e) => e.source === "refusal")).toBe(true);
  expect(
    ofType(events, "turn_end").every((t) => t.isError && t.terminalReason === "api_error"),
  ).toBe(true);
  expect(ofType(events, "compact_failed").length).toBe(6);
});

test("error-model-not-found: one api error from the synthetic message, no assistant text", () => {
  const { events } = mapFixture("error-model-not-found");
  const errors = ofType(events, "error");
  expect(errors).toHaveLength(1);
  expect(errors[0]).toMatchObject({ source: "api" });
  expect(errors[0]?.message).toMatch(/issue with the selected model/);
  expect(ofType(events, "assistant_text")).toEqual([]);
});

test("error-resume-missing-session: a result before any init is only a resume error", () => {
  expect(mapFixture("error-resume-missing-session", { resumed: true }).events).toEqual([
    {
      type: "error",
      source: "resume",
      message: "No conversation found with session ID: 00000000-0000-4000-8000-000000000000",
    },
  ]);
  expect(mapFixture("error-resume-missing-session", { resumed: false }).events[0]).toMatchObject({
    source: "spawn",
  });
});

test("resume-after-sigkill-orphans: orphan reports, then an origin-tagged turn, then the real turn", () => {
  const { events, types } = mapFixture("resume-after-sigkill-orphans", { resumed: true });
  expect(types.slice(0, 6)).toEqual([
    "background_task_finished",
    "background_task_finished",
    "session_started",
    "turn_started",
    "usage",
    "turn_end",
  ]);
  expect(ofType(events, "background_task_finished")[0]).toMatchObject({ outcome: "stopped" });
  expect(ofType(events, "background_task_finished")[0]?.summary).toMatch(/^Orphaned/);
  const ends = ofType(events, "turn_end");
  expect(ends[0]).toMatchObject({ originKind: "task-notification", numTurns: 0 });
  expect(ends[1]?.originKind).toBeUndefined();
});

test("background-bash-start-finish: background task lifecycle and a self-started turn", () => {
  const { events } = mapFixture("background-bash-start-finish");
  expect(ofType(events, "background_task_started")).toEqual([
    {
      type: "background_task_started",
      taskId: "bu2glf4ey",
      callId: expect.any(String),
      kind: "shell",
      command: "sleep 8; echo BG-FINISHED-7731",
      description: "Run delayed echo in background",
    },
  ]);
  expect(ofType(events, "background_task_finished")).toEqual([
    {
      type: "background_task_finished",
      taskId: "bu2glf4ey",
      outcome: "completed",
      summary: expect.any(String),
    },
  ]);
  expect(ofType(events, "background_tasks").map((b) => b.tasks.length)).toEqual([1, 0]);
  expect(ofType(events, "turn_end").map((t) => t.originKind)).toEqual([
    undefined,
    "task-notification",
  ]);
});

test("a foreground Bash result drops its stored input; one with a backgroundTaskId keeps it until the task starts", () => {
  const s = createMapperState({ resumed: false });
  const call = (id: string, command: string) =>
    mapEvents(
      {
        type: "assistant",
        message: {
          id: `m-${id}`,
          role: "assistant",
          content: [{ type: "tool_use", id, name: "Bash", input: { command } }],
        },
      },
      s,
    );
  const result = (id: string, toolUseResult: unknown) =>
    mapEvents(
      {
        type: "user",
        message: {
          role: "user",
          content: [{ type: "tool_result", tool_use_id: id, content: "ok" }],
        },
        tool_use_result: toolUseResult,
      },
      s,
    );
  call("toolu_fg", "ls");
  expect(s.toolInputs.has("toolu_fg")).toBe(true);
  result("toolu_fg", { stdout: "ok", stderr: "", interrupted: false });
  expect(s.toolInputs.has("toolu_fg")).toBe(false);
  call("toolu_bg", "sleep 99");
  result("toolu_bg", { stdout: "", stderr: "", backgroundTaskId: "bt1" });
  expect(s.toolInputs.has("toolu_bg")).toBe(true);
  const out = mapEvents(
    {
      type: "system",
      subtype: "task_started",
      task_id: "bt1",
      tool_use_id: "toolu_bg",
      task_type: "local_bash",
      is_backgrounded: true,
      description: "d",
    },
    s,
  );
  expect(ofType(out, "background_task_started")[0]).toMatchObject({ command: "sleep 99" });
  expect(s.toolInputs.has("toolu_bg")).toBe(false);
});

test("a backgrounded subagent keeps its subagent type on the started event", () => {
  const s = createMapperState({ resumed: false });
  const out = mapEvents(
    {
      type: "system",
      subtype: "task_started",
      task_id: "a1",
      task_type: "local_agent",
      is_backgrounded: true,
      subagent_type: "Explore",
      description: "Survey the repo",
    },
    s,
  );
  expect(ofType(out, "background_task_started")).toEqual([
    {
      type: "background_task_started",
      taskId: "a1",
      kind: "agent",
      description: "Survey the repo",
      subagentType: "Explore",
    },
  ]);
});

test("background_tasks keeps awaited only when the source has it", () => {
  const s = createMapperState({ resumed: false });
  const out = mapEvents(
    {
      type: "system",
      subtype: "background_tasks_changed",
      tasks: [
        { task_id: "a1", task_type: "local_agent", awaited: true },
        { task_id: "a2", task_type: "local_agent" },
      ],
    },
    s,
  );
  const [bt] = ofType(out, "background_tasks");
  expect(bt?.tasks[0]).toEqual({ taskId: "a1", kind: "agent", awaited: true });
  expect(bt?.tasks[1]).toEqual({ taskId: "a2", kind: "agent" });
  expect(bt?.tasks[1]).not.toHaveProperty("awaited");
});

test.each(["midturn-messages-absorbed", "user-message-priority-now"])(
  "%s: a long foreground Bash is not a background task",
  (name) => {
    const { events } = mapFixture(name);
    expect(ofType(events, "background_task_started")).toEqual([]);
    expect(ofType(events, "background_task_finished")).toEqual([]);
  },
);

test("cron-create-fire-delete: cron ids, and the firing turn is tagged cron", () => {
  const { events } = mapFixture("cron-create-fire-delete");
  expect(ofType(events, "cron_created")).toEqual([
    {
      type: "cron_created",
      cronId: "046617ac",
      recurring: true,
      humanSchedule: "Every minute",
      nextFireAt: expect.any(Number),
      durable: false,
    },
  ]);
  expect(ofType(events, "cron_deleted")).toEqual([{ type: "cron_deleted", cronId: "046617ac" }]);
  expect(ofType(events, "turn_end").map((t) => t.originKind)).toEqual([
    undefined,
    "cron",
    undefined,
  ]);
});

test("cron-oneshot: one-shot cron, firing tagged cron, no cron_deleted", () => {
  const { events } = mapFixture("cron-oneshot");
  expect(ofType(events, "cron_created")[0]).toMatchObject({ cronId: "42441813", recurring: false });
  expect(ofType(events, "cron_deleted")).toEqual([]);
  expect(ofType(events, "turn_end").map((t) => t.originKind)).toEqual([
    undefined,
    "cron",
    undefined,
  ]);
});

test("permission-denied: classifier denial", () => {
  const { events } = mapFixture("permission-denied");
  expect(ofType(events, "permission_denied")[0]).toMatchObject({
    toolName: "Bash",
    reasonType: "classifier",
  });
});

test("usage is per turn even though result totals are cumulative", () => {
  const { events } = mapFixture("error-refusal-and-failed-compaction");
  const costs = ofType(events, "usage").map((u) => u.costUsd ?? 0);
  // cumulative totals were 0.0117 → 0.127 → 0.404 → 0.776; per-turn deltas are all well below the totals
  expect(costs[0]).toBeCloseTo(0.0117, 3);
  expect(costs[3]).toBeLessThan(0.5);
  expect(costs.reduce((a, b) => a + b, 0)).toBeCloseTo(0.776, 2);
});

test("every rate limit event maps to rate_limit_status; only rejected also emits rate_limited", () => {
  const s = createMapperState({ resumed: false });
  const rl = (status: string, utilization = 0.97) => ({
    type: "rate_limit_event",
    rate_limit_info: {
      status,
      resetsAt: 1795027800,
      rateLimitType: "five_hour",
      overageStatus: "rejected",
      utilization,
    },
  });
  const status = (st: string, utilization: number) => ({
    type: "rate_limit_status",
    status: st,
    rateLimitType: "five_hour",
    resetsAt: 1795027800,
    utilization,
  });
  expect(mapEvents(rl("allowed", 0.1), s)).toEqual([status("allowed", 0.1)]);
  expect(mapEvents(rl("allowed_warning", 0.82), s)).toEqual([status("allowed_warning", 0.82)]);
  expect(mapEvents(rl("rejected"), s)).toEqual([
    status("rejected", 0.97),
    {
      type: "rate_limited",
      status: "rejected",
      resetsAt: 1795027800,
      rateLimitType: "five_hour",
      utilization: 0.97,
    },
  ]);
});

test("a real rate_limit_event carries utilization only inside unifiedWindows", () => {
  const lines = readFileSync(`${FIXTURES_DIR}rate-limit-event-live-allowed.ndjson`, "utf8")
    .split("\n")
    .filter((l) => l.trim())
    .map((l) => JSON.parse(l));
  const s = createMapperState({ resumed: false });
  const out = lines.flatMap((l) => mapEvents(l, s));
  expect(out).toEqual([
    {
      type: "rate_limit_status",
      status: "allowed",
      rateLimitType: "five_hour",
      resetsAt: 1795209600,
      utilization: 0.01,
    },
  ]);
});

test("a real-shape rejected event: rate_limited carries the window's utilization and reset too", () => {
  const s = createMapperState({ resumed: false });
  const out = mapEvents(
    {
      type: "rate_limit_event",
      rate_limit_info: {
        status: "rejected",
        rateLimitType: "five_hour",
        unifiedWindows: { five_hour: { utilization: 1, resetsAt: 1795209600, status: "rejected" } },
      },
    },
    s,
  );
  expect(out).toEqual([
    {
      type: "rate_limit_status",
      status: "rejected",
      rateLimitType: "five_hour",
      utilization: 1,
      resetsAt: 1795209600,
    },
    {
      type: "rate_limited",
      status: "rejected",
      rateLimitType: "five_hour",
      utilization: 1,
      resetsAt: 1795209600,
    },
  ]);
});

test("a rate_limit_event without rateLimitType: the status has no type rather than an invented one", () => {
  const s = createMapperState({ resumed: false });
  expect(
    mapEvents(
      { type: "rate_limit_event", rate_limit_info: { status: "allowed", resetsAt: 1795209600 } },
      s,
    ),
  ).toEqual([{ type: "rate_limit_status", status: "allowed", resetsAt: 1795209600 }]);
});

test("rate_limit_status without a known status is not invented", () => {
  const s = createMapperState({ resumed: false });
  expect(mapEvents({ type: "rate_limit_event", rate_limit_info: { status: "weird" } }, s)).toEqual(
    [],
  );
});

test("unknown types are logged once but are a notice every time", () => {
  const seen: string[] = [];
  const s = createMapperState({ resumed: false, onUnmapped: (k) => seen.push(k) });
  const notice = (nativeType: string, payload: unknown) => ({
    type: "notice",
    harness: "claude",
    nativeType,
    text: `Claude Code sent an event this view doesn't show \u00b7 ${nativeType}`,
    level: "info",
    payload,
  });
  expect(mapEvents({ type: "brand_new" }, s)).toEqual([notice("brand_new", { type: "brand_new" })]);
  // a repeat in the same turn keeps the text but drops the raw payload
  const { payload: _p, ...bare } = notice("brand_new", undefined);
  expect(mapEvents({ type: "brand_new" }, s)).toEqual([bare]);
  expect(mapEvents({ type: "system", subtype: "brand_new" }, s)).toEqual([
    notice("system/brand_new", { type: "system", subtype: "brand_new" }),
  ]);
  expect(seen).toEqual(["brand_new", "system/brand_new"]);
});

test("an unknown system subtype is a notice every time", () => {
  const s = createMapperState({ resumed: false });
  const line = { type: "system", subtype: "brand_new" };
  for (let i = 0; i < 2; i++)
    expect(ofType(mapEvents(line, s), "notice")).toEqual([
      expect.objectContaining({ nativeType: "system/brand_new", level: "info", harness: "claude" }),
    ]);
});

// Spec §6.2: every dropped kind yields nothing (and is not reported as unmapped).
// Minimal lines, shaped after the fixtures.
const SID = { session_id: "s-1", uuid: "u-1" };
const dropped: [string, unknown][] = [
  [
    "system/thinking_tokens",
    {
      type: "system",
      subtype: "thinking_tokens",
      estimated_tokens: 50,
      estimated_tokens_delta: 50,
      ...SID,
    },
  ],
  [
    "system/commands_changed",
    {
      type: "system",
      subtype: "commands_changed",
      commands: [{ name: "x", description: "y", argumentHint: "" }],
      ...SID,
    },
  ],
  [
    "system/task_updated",
    {
      type: "system",
      subtype: "task_updated",
      task_id: "t1",
      run_id: "r1",
      patch: { status: "completed", end_time: 1 },
      ...SID,
    },
  ],
  [
    "system/task_progress",
    {
      type: "system",
      subtype: "task_progress",
      task_id: "t1",
      run_id: "r1",
      tool_use_id: "toolu_1",
      description: "Running",
      usage: { total_tokens: 1, tool_uses: 1, duration_ms: 1 },
      last_tool_name: "Bash",
      ...SID,
    },
  ],
  ["tool_progress", { type: "tool_progress", tool_use_id: "toolu_1", elapsed_time_seconds: 3 }],
  ["keep_alive", { type: "keep_alive" }],
  ["auth_status", { type: "auth_status", isAuthenticating: false, output: [] }],
  [
    "system/informational",
    {
      type: "system",
      subtype: "informational",
      content: "safeguards notice",
      level: "notice",
      ...SID,
    },
  ],
  [
    "system/hook_started",
    { type: "system", subtype: "hook_started", hook_id: "h1", hook_name: "SessionStart", ...SID },
  ],
  [
    "system/hook_response",
    {
      type: "system",
      subtype: "hook_response",
      hook_id: "h1",
      hook_name: "SessionStart",
      output: "",
      exit_code: 0,
      ...SID,
    },
  ],
  [
    "system/hook_progress",
    { type: "system", subtype: "hook_progress", hook_id: "h1", hook_name: "SessionStart", ...SID },
  ],
  [
    "system/status compacting",
    { type: "system", subtype: "status", status: "compacting", compact_output_chars: 0, ...SID },
  ],
  [
    "system/status success",
    { type: "system", subtype: "status", status: null, compact_result: "success", ...SID },
  ],
  [
    "control_response",
    {
      type: "control_response",
      response: { subtype: "success", request_id: "r", response: { still_queued: [] } },
    },
  ],
  [
    "command_lifecycle",
    {
      type: "command_lifecycle",
      command_uuid: "c1",
      state: "started",
      wakeup_source: "schedule_wakeup",
      ...SID,
    },
  ],
  [
    "command_lifecycle completed",
    { type: "command_lifecycle", command_uuid: "c1", state: "completed", ...SID },
  ],
  [
    "user isReplay",
    {
      type: "user",
      message: { role: "user", content: "<local-command-stdout>Compacted </local-command-stdout>" },
      parent_tool_use_id: null,
      isReplay: true,
      ...SID,
    },
  ],
  [
    "user isReplay tool_result",
    {
      type: "user",
      message: {
        role: "user",
        content: [{ type: "tool_result", tool_use_id: "toolu_1", content: "x" }],
      },
      isReplay: true,
      ...SID,
    },
  ],
  [
    "user text (not a summary)",
    {
      type: "user",
      message: {
        role: "user",
        content: [{ type: "text", text: "[Request interrupted by user for tool use]" }],
      },
      parent_tool_use_id: null,
      ...SID,
    },
  ],
  [
    "user string content",
    { type: "user", message: { role: "user", content: "plain text" }, ...SID },
  ],
  [
    "synthetic assistant with local_command_source",
    {
      type: "assistant",
      message: {
        model: "<synthetic>",
        role: "assistant",
        content: [{ type: "text", text: "Not enough messages to compact." }],
        stop_reason: "end_turn",
      },
      parent_tool_use_id: null,
      local_command_source:
        "<local-command-stdout>Not enough messages to compact.</local-command-stdout>",
      local_command_run: { command: "compact", args: "" },
      ...SID,
    },
  ],
  [
    "assistant thinking block",
    {
      type: "assistant",
      message: {
        model: "claude-haiku-5-5",
        role: "assistant",
        content: [{ type: "thinking", thinking: "", signature: "sig" }],
        stop_reason: null,
      },
      parent_tool_use_id: null,
      ...SID,
    },
  ],
];

describe("spec §6.2 drops", () => {
  test.each(dropped)("%s yields nothing", (_name, line) => {
    const seen: string[] = [];
    // Mid-turn state (init seen), the realistic context for every dropped line.
    const s = createMapperState({ resumed: false, onUnmapped: (k) => seen.push(k) });
    mapEvents(
      {
        type: "system",
        subtype: "init",
        session_id: "s-1",
        model: "m",
        cwd: "/w",
        claude_code_version: "2.1.327",
      },
      s,
    );
    expect(mapEvents(line, s)).toEqual([]);
    expect(seen).toEqual([]);
  });
});

test("system/model_refusal_fallback maps to a quiet model_fallback, not an error", () => {
  const s = createMapperState({ resumed: false });
  mapEvents(
    {
      type: "system",
      subtype: "init",
      session_id: "s-1",
      model: "m",
      cwd: "/w",
      claude_code_version: "2.1.327",
    },
    s,
  );
  expect(
    mapEvents(
      {
        type: "system",
        subtype: "model_refusal_fallback",
        message: "Switched to a fallback model",
        ...SID,
      },
      s,
    ),
  ).toEqual([{ type: "model_fallback", message: "Switched to a fallback model" }]);
  expect(mapEvents({ type: "system", subtype: "model_refusal_fallback", ...SID }, s)).toEqual([
    { type: "model_fallback", message: "A fallback model took over" },
  ]);
});

test("a notice's payload is kept for the first of its type each turn, then again after the next init", () => {
  const s = createMapperState({ resumed: false });
  const first = ofType(mapEvents({ type: "brand_new", a: 1 }, s), "notice")[0];
  const second = ofType(mapEvents({ type: "brand_new", a: 2 }, s), "notice")[0];
  expect(first).toHaveProperty("payload", { type: "brand_new", a: 1 });
  expect(second).not.toHaveProperty("payload");
  mapEvents({ type: "system", subtype: "init", session_id: "s", model: "m" }, s);
  expect(ofType(mapEvents({ type: "brand_new", a: 3 }, s), "notice")[0]).toHaveProperty("payload");
});

test("a line without a string type is a notice with nativeType unknown", () => {
  const s = createMapperState({ resumed: false });
  expect(ofType(mapEvents({ type: 5, x: 1 }, s), "notice")).toEqual([
    expect.objectContaining({ nativeType: "unknown", harness: "claude" }),
  ]);
});

test("api_retry with a non-finite attempt or max stays finite", () => {
  const s = createMapperState({ resumed: false });
  const line = {
    type: "system",
    subtype: "api_retry",
    attempt: Number.NaN,
    max_retries: Number.NaN,
    error: "x",
  };
  expect(mapEvents(line, s)).toEqual([{ type: "retrying", attempt: 0, message: "x" }]);
});

test("api_retry becomes retrying", () => {
  const { events } = mapFixture("error-invalid-oauth-token");
  expect(ofType(events, "retrying")[0]).toEqual({
    type: "retrying",
    attempt: 1,
    max: 10,
    message: "authentication_failed",
  });
});

test("error-invalid-oauth-token: error code, the credential's fault, and apiErrorStatus", () => {
  const { events, unmapped } = mapFixture("error-invalid-oauth-token");
  expect(unmapped).toEqual([]);
  const errors = ofType(events, "error");
  expect(errors).toHaveLength(1);
  // #148: a rejected token is the credential's fault, so the runtime marks it rejected.
  expect(errors[0]).toMatchObject({
    source: "api",
    code: "authentication_failed",
    fix: "credentials",
  });
  expect(ofType(events, "turn_end")[0]).toMatchObject({ isError: true, apiErrorStatus: 401 });
});

test("#148: an api_error result with a 401 or 403 and no earlier error is the credential's fault", () => {
  for (const status of [401, 403]) {
    const s = createMapperState({ resumed: false });
    s.sawInit = true; // mid-session: the init line came earlier
    const line = {
      type: "result",
      subtype: "error_during_execution",
      is_error: true,
      terminal_reason: "api_error",
      api_error_status: status,
      result: "Forbidden",
    };
    expect(ofType(mapEvents(line, s), "error")).toEqual([
      {
        type: "error",
        source: "api",
        message: "Forbidden",
        code: "authentication_failed",
        fix: "credentials",
      },
    ]);
  }
  const s = createMapperState({ resumed: false });
  s.sawInit = true;
  const other = {
    type: "result",
    is_error: true,
    terminal_reason: "api_error",
    api_error_status: 500,
    result: "Internal error",
  };
  expect(ofType(mapEvents(other, s), "error")).toEqual([
    { type: "error", source: "api", message: "Internal error" },
  ]);
});

test("permission-deny-rules: one system denial, one derived from tool_result_meta, no duplicates", () => {
  const { events } = mapFixture("permission-deny-rules");
  const denials = ofType(events, "permission_denied");
  expect(denials).toHaveLength(2);
  expect(denials[0]).toMatchObject({ toolName: "Bash", reasonType: "subcommandResults" });
  expect(denials[1]).toMatchObject({
    toolName: "Read",
    reasonType: "rule",
    reason: "File is in a directory that is denied by your permission settings.",
  });
  // the derived denial precedes its tool_result
  const types = events.map((e) => e.type);
  const readDenial = types.indexOf("permission_denied", types.indexOf("permission_denied") + 1);
  expect(types[readDenial + 1]).toBe("tool_result");
});

test("permission-denied (classifier): no derived duplicate", () => {
  const { events } = mapFixture("permission-denied");
  const ids = ofType(events, "permission_denied").map((d) => d.callId);
  expect(new Set(ids).size).toBe(ids.length);
});

test("permission_denials fallback on result for an unreported id", () => {
  const s = createMapperState({ resumed: false });
  mapEvents({ type: "system", subtype: "init", session_id: "s", model: "m" }, s);
  mapEvents(
    {
      type: "assistant",
      message: { model: "m", content: [{ type: "tool_use", id: "t1", name: "Edit", input: {} }] },
    },
    s,
  );
  const out = mapEvents(
    {
      type: "result",
      is_error: false,
      num_turns: 1,
      permission_denials: [{ tool_name: "Edit", tool_use_id: "t1" }],
    },
    s,
  );
  expect(out[0]).toEqual({
    type: "permission_denied",
    toolName: "Edit",
    callId: "t1",
    reasonType: "rule",
    reason: "Denied by a permission rule",
  });
});

test("session_state_changed yields nothing", () => {
  const st = createMapperState({ resumed: false });
  expect(
    mapEvents({ type: "system", subtype: "session_state_changed", state: "idle" }, st),
  ).toEqual([]);
});

test("the rejected rate-limit fixture maps to rate_limited", () => {
  const evs = mapFixture("rate-limit-event-rejected").events;
  expect(evs.find((e) => e.type === "rate_limited")).toMatchObject({
    status: "rejected",
    rateLimitType: "five_hour",
  });
});

test("session_started carries the MCP connection results (fixture mcp-http-env-header)", () => {
  const { events } = mapFixture("mcp-http-env-header");
  const s = events.find((e) => e.type === "session_started");
  expect(s).toMatchObject({ mcpServers: [{ name: "factory", status: "connected" }] });
});

// Spec §9.1 (Q16): per-op detail on tool_result, built from `tool_use_result` and bounded.
describe("tool_result.detail", () => {
  // biome-ignore lint/suspicious/noExplicitAny: fixture lines are parsed JSON
  type Line = Record<string, any>;
  /** The mapped tool_result for the first fixture `user` line matching `pick`. */
  function mapFixtureLine(name: string, pick: (l: Line) => unknown) {
    const line = (readFixture(name) as Line[]).find((l) => l.type === "user" && pick(l));
    if (!line) throw new Error(`no matching line in ${name}`);
    const id = line.message.content.find((b: Line) => b.type === "tool_result").tool_use_id;
    const { events } = mapFixture(name);
    return ofType(events, "tool_result").filter((e) => e.callId === id);
  }
  const toolResult = (out: Extract<HarnessEvent, { type: "tool_result" }>[]) => {
    expect(out).toHaveLength(1);
    return out[0] as Extract<HarnessEvent, { type: "tool_result" }>;
  };

  test("Edit detail from factory-mcp-and-project-symlink-edits: hunks, no originalFile", () => {
    const out = mapFixtureLine(
      "factory-mcp-and-project-symlink-edits",
      (l) => l.tool_use_result?.structuredPatch,
    );
    const detail = toolResult(out).detail;
    expect(detail).toEqual({
      op: "edit",
      files: [
        {
          path: expect.any(String),
          change: "update",
          hunks: [expect.objectContaining({ oldStart: 1, oldLines: 4, newStart: 1, newLines: 4 })],
        },
      ],
    });
    expect(JSON.stringify(detail)).not.toContain("originalFile");
  });

  test("a Write create carries hunks built from its content", () => {
    const hunks = (content: string) => {
      const d = claudeDetail("Write", { file_path: "/w/a.txt", content }, { type: "create" }, "ok");
      return (d as { files: { hunks: unknown[]; change: string }[] }).files;
    };
    expect(hunks("one\ntwo\n")).toEqual([
      {
        path: "/w/a.txt",
        change: "create",
        hunks: [{ oldStart: 0, oldLines: 0, newStart: 1, newLines: 2, lines: ["+one", "+two"] }],
      },
    ]);
    expect(hunks("")[0]?.hunks).toEqual([]);
  });

  test("Write create from project-edits-with-additional-directories: one add-everything hunk", () => {
    const out = mapFixtureLine(
      "project-edits-with-additional-directories",
      (l) => l.tool_use_result?.type === "create",
    );
    const files = (toolResult(out).detail as { files: { change: string; hunks: Hunk[] }[] }).files;
    expect(files[0]?.change).toBe("create");
    expect(
      files[0]?.hunks.every((h) => h.oldLines === 0 && h.lines.every((l) => l.startsWith("+"))),
    ).toBe(true);
  });

  test("Bash detail from background-bash-start-finish: backgroundTaskId, interrupted", () => {
    const out = mapFixtureLine(
      "background-bash-start-finish",
      (l) => l.tool_use_result?.backgroundTaskId,
    );
    expect(toolResult(out).detail).toEqual({
      op: "shell",
      interrupted: false,
      backgroundTaskId: "bu2glf4ey",
    });
  });

  test("a Bash result's stderr is split out, never appended", () => {
    const state = createMapperState({ resumed: false });
    mapEvents(
      {
        type: "assistant",
        message: {
          content: [{ type: "tool_use", id: "toolu_a", name: "Bash", input: { command: "x" } }],
        },
      },
      state,
    );
    const out = mapEvents(
      {
        type: "user",
        message: {
          content: [{ type: "tool_result", tool_use_id: "toolu_a", content: "out\nboom" }],
        },
        tool_use_result: { stdout: "out\n", stderr: "boom", interrupted: false },
      },
      state,
    );
    const r = ofType(out, "tool_result")[0];
    expect(r?.text).toBe("out\n");
    expect(r?.detail).toMatchObject({ op: "shell", stderr: "boom" });
  });

  test("text Read from factory-mcp-and-project-symlink-edits: numbered lines and range", () => {
    const out = mapFixtureLine(
      "factory-mcp-and-project-symlink-edits",
      (l) => l.tool_use_result?.type === "text",
    );
    const r = toolResult(out);
    expect(r.detail).toEqual({
      op: "read",
      lines: expect.any(Array),
      startLine: 1,
      numLines: 5,
      totalLines: 5,
    });
    const lines = (r.detail as { lines: { n: number | null; text: string }[] }).lines;
    expect(lines.map((l) => l.n)).toEqual([1, 2, 3, 4, 5]);
    expect(r.text).toContain("export const config"); // the content stays unchanged
  });

  test("image Read never copies file.base64 (spike attach-file-path trace)", () => {
    const out = mapFixtureLine("u3/attach-file-path", (l) => l.tool_use_result?.type === "image");
    const detail = toolResult(out).detail;
    expect(detail).toEqual({ op: "read", image: { bytes: 185, width: 64, height: 128 } });
    expect(JSON.stringify(detail)).not.toContain("base64");
  });

  test("Agent detail: async launch (background-subagent-stdin-closed)", () => {
    const out = mapFixtureLine(
      "background-subagent-stdin-closed",
      (l) => l.tool_use_result?.isAsync,
    );
    expect(toolResult(out).detail).toEqual({ op: "subagent", async: true });
  });

  test("Agent detail: foreground totals (spike partial-thinking-summaries-forward-subagent)", () => {
    const out = mapFixtureLine(
      "u3/partial-thinking-summaries-forward-subagent",
      (l) => l.tool_use_result?.totalToolUseCount !== undefined,
    );
    expect(toolResult(out).detail).toEqual({
      op: "subagent",
      toolUses: 0,
      tokens: 12512,
      durationMs: 1082,
    });
  });

  test("a tool with no detail shape (CronCreate) carries none", () => {
    const out = mapFixtureLine("cron-create-fire-delete", (l) => l.tool_use_result?.humanSchedule);
    expect(toolResult(out)).not.toHaveProperty("detail");
  });

  test("a failed Edit (string tool_use_result) carries none", () => {
    expect(claudeDetail("Edit", {}, "Error: String to replace not found", "")).toBeUndefined();
  });

  test("an MCP result carries structuredContent as structured", () => {
    expect(claudeDetail("mcp__s__t", {}, { structuredContent: { a: 1 } }, "x")).toEqual({
      op: "mcp",
      structured: { a: 1 },
    });
  });

  test("a Grep result's detail is its parsed search", () => {
    expect(
      claudeDetail("Grep", { pattern: "x" }, { mode: "files_with_matches" }, "Found 1 file\na.ts"),
    ).toEqual({ op: "search", result: { kind: "files", count: 1, files: ["a.ts"] } });
  });

  const hunkOf = (n: number, width: number) => ({
    oldStart: n,
    oldLines: 1,
    newStart: n,
    newLines: 1,
    lines: [`-${"a".repeat(width)}`, `+${"b".repeat(width)}`],
  });
  const editFile = (d: ReturnType<typeof claudeDetail>) =>
    (d as { files: { hunks: unknown[]; partial?: true }[] }).files[0];

  test("hunks stop at 32 KiB serialized and set partial", () => {
    const structuredPatch = Array.from({ length: 40 }, (_, i) => hunkOf(i + 1, 1000));
    const file = editFile(
      claudeDetail("MultiEdit", { file_path: "/a" }, { structuredPatch, originalFile: "x" }, ""),
    );
    expect(file?.partial).toBe(true);
    const hunks = file?.hunks ?? [];
    expect(hunks.length).toBeGreaterThan(0);
    expect(hunks.length).toBeLessThan(40);
    expect(Buffer.byteLength(JSON.stringify(hunks))).toBeLessThanOrEqual(32 * 1024);
    expect(hunks).toEqual(structuredPatch.slice(0, hunks.length));
    // one more hunk would have crossed the limit
    expect(
      Buffer.byteLength(JSON.stringify(structuredPatch.slice(0, hunks.length + 1))),
    ).toBeGreaterThan(32 * 1024);
  });

  test("hunks under the limit are all kept, without partial", () => {
    const structuredPatch = Array.from({ length: 3 }, (_, i) => hunkOf(i + 1, 10));
    expect(
      claudeDetail("Write", { file_path: "/a" }, { type: "update", structuredPatch }, ""),
    ).toEqual({
      op: "edit",
      files: [{ path: "/a", change: "update", hunks: structuredPatch }],
    });
  });

  test("stderr is cut at 16 KiB, keeping its tail (the final error)", () => {
    const stderrFull = `warning: first\n${"\u00e9".repeat(20 * 1024)}\nError: the final failure`;
    const detail = claudeDetail(
      "Bash",
      {},
      {
        stdout: "",
        stderr: stderrFull,
        interrupted: true,
        isImage: false,
        noOutputExpected: false,
      },
      stderrFull, // Claude Code puts stderr at the end of the content
    );
    expect(detail).toMatchObject({ op: "shell", interrupted: true });
    const stderr = (detail as { stderr: string }).stderr;
    expect(Buffer.byteLength(stderr)).toBeLessThanOrEqual(16 * 1024);
    expect(Buffer.byteLength(stderr)).toBeGreaterThan(16 * 1024 - 4);
    expect(stderr).not.toContain("warning: first");
    expect(stderr.endsWith("\nError: the final failure")).toBe(true);
    const lead = stderr.slice(0, stderr.indexOf("\n"));
    expect(lead).toBe("\u00e9".repeat(lead.length)); // no split code point
  });

  test("a line with two tool results gives neither a detail", () => {
    const state = createMapperState({ resumed: false });
    mapEvents(
      {
        type: "assistant",
        message: {
          content: [
            { type: "tool_use", id: "toolu_a", name: "Bash", input: { command: "ls" } },
            { type: "tool_use", id: "toolu_b", name: "Bash", input: { command: "pwd" } },
          ],
        },
        ...SID,
      },
      state,
    );
    const out = mapEvents(
      {
        type: "user",
        message: {
          content: [
            { type: "tool_result", tool_use_id: "toolu_a", content: "a" },
            { type: "tool_result", tool_use_id: "toolu_b", content: "b" },
          ],
        },
        tool_use_result: { stdout: "b", stderr: "", interrupted: false },
        ...SID,
      },
      state,
    );
    const results = ofType(out, "tool_result");
    expect(results).toHaveLength(2);
    for (const r of results) expect(r).not.toHaveProperty("detail");
  });

  test("every mapped detail parses with the shared schema", () => {
    for (const name of fixtureNames()) {
      const { events } = mapFixture(name, { resumed: name.includes("resume") });
      for (const e of ofType(events, "tool_result"))
        if (e.detail) expect(toolDetailSchema.safeParse(e.detail).success).toBe(true);
    }
  });
});

describe("input_accepted", () => {
  test("a mid-turn write is accepted at the next top-level tool result", () => {
    const fx = createMapperState({ resumed: false });
    const events: HarnessEvent[] = [];
    let marked = false;
    for (const line of readFixture("midturn-messages-absorbed")) {
      events.push(...mapEvents(line, fx));
      const l = line as { type?: string; subtype?: string };
      if (!marked && l.type === "system" && l.subtype === "init") {
        markInputPending(fx);
        marked = true;
      }
    }
    const types = events.map((e) => e.type);
    expect(types.filter((t) => t === "input_accepted")).toHaveLength(1);
    expect(types[types.indexOf("input_accepted") - 1]).toBe("tool_result");
    // mark again mid-turn, then feed a top-level tool result
    const s2 = createMapperState({ resumed: false });
    mapEvents({ type: "system", subtype: "init", session_id: "s", model: "m" }, s2);
    markInputPending(s2);
    const nested = mapEvents(
      {
        type: "user",
        parent_tool_use_id: "toolu_p",
        message: { content: [{ type: "tool_result", tool_use_id: "n", content: "x" }] },
      },
      s2,
    );
    expect(ofType(nested, "input_accepted")).toHaveLength(0);
    const top = mapEvents(
      {
        type: "user",
        message: { content: [{ type: "tool_result", tool_use_id: "t", content: "x" }] },
      },
      s2,
    );
    expect(top.map((e) => e.type)).toEqual(["tool_result", "input_accepted"]);
    const again = mapEvents(
      {
        type: "user",
        message: { content: [{ type: "tool_result", tool_use_id: "u", content: "x" }] },
      },
      s2,
    );
    expect(again.map((e) => e.type)).toEqual(["tool_result"]);
  });
});

describe("background Monitor", () => {
  test("a background Monitor reports kind monitor with its redacted URL", () => {
    const s = createMapperState({ resumed: false });
    mapEvents(
      {
        type: "assistant",
        message: {
          content: [
            {
              type: "tool_use",
              id: "toolu_m",
              name: "Monitor",
              input: { ws: { url: "wss://user:pw@host.example/p?token=1" }, persistent: true },
            },
          ],
        },
      },
      s,
    );
    const out = mapEvents(
      {
        type: "system",
        subtype: "task_started",
        task_id: "m1",
        tool_use_id: "toolu_m",
        task_type: "local_bash",
        is_backgrounded: true,
      },
      s,
    );
    expect(ofType(out, "background_task_started")).toEqual([
      {
        type: "background_task_started",
        taskId: "m1",
        callId: "toolu_m",
        kind: "monitor",
        command: "wss://host.example/p",
        commandRedacted: true,
        monitor: { persistent: true },
      },
    ]);
  });

  test("background-monitor-keeps-process-alive: its started task is a monitor", () => {
    const { events } = mapFixture("background-monitor-keeps-process-alive");
    const started = ofType(events, "background_task_started");
    expect(started.length).toBeGreaterThan(0);
    expect(started.some((t) => t.kind === "monitor")).toBe(true);
  });
});

describe("local command output (U3 §13.3, spike slash-local-commands)", () => {
  // The driver's `in` lines are what it wrote, not stdout: only `out` lines reach the mapper.
  const out = (readFixture("u3/slash-local-commands") as { dir: string }[]).filter(
    (l) => l.dir === "out",
  );
  const mapped = () => {
    const state = createMapperState({ resumed: false });
    return out.flatMap((l) => mapEvents(l, state));
  };

  test("/context, /cost and /usage results map to command_output before the turn ends", () => {
    const events = mapped();
    for (const e of events) expect(anyEventSchema.safeParse(e).success).toBe(true);
    const outputs = ofType(events, "command_output");
    expect(outputs.map((e) => e.command)).toEqual(["context", "cost", "usage"]);
    expect(outputs[0]?.text).toMatch(/^## Context Usage\n/);
    expect(outputs[0]?.text).toContain("| Category | Tokens | Percentage |");
    expect(outputs[2]?.text).toMatch(/^Estimated cost: {8}\$0\.0019\n/);
    // The `<synthetic>` assistant line stays dropped: no assistant_text.
    expect(ofType(events, "assistant_text")).toEqual([]);
    const types = events.map((e) => e.type).filter((t) => t !== "turn_started");
    expect(types.slice(0, 4)).toEqual(["session_started", "command_output", "usage", "turn_end"]);
  });

  test("other local commands and empty results map to no command_output", () => {
    const state = createMapperState({ resumed: false });
    mapLine({ type: "system", subtype: "init", session_id: "s", model: "m", cwd: "/w" }, state);
    const r = (local_command: string, result: unknown) =>
      ofType(
        mapEvents(
          { type: "result", subtype: "success", num_turns: 0, local_command, result },
          state,
        ),
        "command_output",
      );
    expect(r("compact", "Compacted")).toEqual([]);
    expect(r("context", "")).toEqual([]);
    expect(r("usage", undefined)).toEqual([]);
    expect(r("stats", "x")).toEqual([{ type: "command_output", command: "stats", text: "x" }]);
  });
});

// U3 §11.1: live events ride beside the persisted ones and never change them. The digest strips
// the reconcile keys (messageId, blockIndex) and the fork anchor (endEntryId, spec §7.5, pinned by its own test) so it
// keeps guarding every other field once they land.
describe("persisted events stay the same", () => {
  const U3 = readdirSync(`${FIXTURES_DIR}u3`)
    .filter((f) => f.endsWith(".jsonl"))
    .map((f) => `u3/${f.replace(/\.jsonl$/, "")}`);
  test.each([...fixtureNames(), ...U3])("%s", (name) => {
    const { events } = mapFixture(name, { resumed: name.includes("resume") });
    const stripped = events.map((e) => {
      const {
        messageId: _m,
        blockIndex: _b,
        endEntryId: _a,
        ...rest
      } = e as HarnessEvent & {
        messageId?: string;
        blockIndex?: number;
        endEntryId?: string;
      };
      return rest;
    });
    const digest = createHash("sha256").update(JSON.stringify(stripped)).digest("hex");
    expect(`${events.length} ${digest}`).toMatchSnapshot();
  });
});

test("a result without num_turns reports no turn count, an explicit 0 stays 0", () => {
  const base = {
    type: "result",
    subtype: "success",
    is_error: false,
    terminal_reason: "completed",
  };
  const init = { type: "system", subtype: "init", session_id: "s-1", model: "m", cwd: "/w" };
  const endOf = (line: unknown) => {
    const s = createMapperState({ resumed: false });
    mapEvents(init, s);
    return ofType(mapEvents(line, s), "turn_end")[0];
  };
  const absent = endOf(base);
  const zero = endOf({ ...base, num_turns: 0 });
  expect(absent).toBeDefined();
  expect(absent?.numTurns).toBeUndefined();
  expect(zero?.numTurns).toBe(0);
});
