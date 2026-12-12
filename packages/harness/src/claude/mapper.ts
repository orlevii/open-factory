import { type HarnessEvent, redactWsUrl } from "@open-factory/shared";
import type { LiveEvent, LiveEventBody } from "../live.ts";
import { bashStdout, claudeArgs, claudeDetail, taskKind, taskOutcome } from "./ops.ts";
import {
  BlockIndexer,
  createStreamState,
  mapStreamEvent,
  mapTaskProgress,
  mapThinkingTokens,
  type StreamState,
} from "./stream.ts";

// Stream-json is untyped JSON from another program; read it defensively.
// biome-ignore lint/suspicious/noExplicitAny: stream-json lines are parsed JSON
type Json = Record<string, any>;

interface ModelUsage {
  inputTokens?: number;
  outputTokens?: number;
  cacheReadInputTokens?: number;
  cacheCreationInputTokens?: number;
  costUSD?: number;
}

export interface MapperState {
  readonly resumed: boolean;
  onUnmapped: (kind: string) => void;
  sawInit: boolean;
  sessionStarted: boolean;
  lastModel: string | undefined;
  heldCompacted: Extract<HarnessEvent, { type: "compacted" }> | undefined;
  foregroundTasks: Set<string>;
  cronCreateCalls: Set<string>;
  errorThisTurn: boolean;
  /** Unmapped native types whose raw payload this turn's notice already kept (later ones keep the text only). */
  noticePayloadKinds: Set<string>;
  cronWakeupPending: boolean;
  /** Set by ClaudeProcess when it writes `/compact`; cleared by the compact `result`. */
  manualCompactPending: boolean;
  reported: Set<string>;
  /** tool_use id to tool name, per process, never reset. */
  toolNames: Map<string, string>;
  /** Inputs by tool_use id: a result's detail reads them (then drops them), and Bash, Monitor, Agent and Task keep theirs until the background task starts or the turn ends. */
  toolInputs: Map<string, unknown>;
  /** The adapter wrote input that no tool result has accepted yet (see `markInputPending`). */
  inputPending: boolean;
  /** tool_use ids already reported as denied, per process, never reset. */
  deniedIds: Set<string>;
  /** The stdout line being mapped (1-based), stamped on every live event (U3 §11.2). */
  line: number;
  /** Reconcile-key indexes per API message (U3 §11.1); reset at turn_end. */
  blocks: BlockIndexer;
  /** Partial-message state (U3 §11.1). */
  stream: StreamState;
  /** The session JSONL `uuid` of this turn's last top-level, non-synthetic assistant line: the turn end's `endEntryId`
   *  (spec §7.5, the fork anchor). Reset at turn_end. */
  lastEntryId: string | undefined;
  /** Live events of the line being mapped. */
  live: LiveEventBody[];
}

export function createMapperState(opts: {
  resumed: boolean;
  onUnmapped?: (kind: string) => void;
}): MapperState {
  return {
    resumed: opts.resumed,
    onUnmapped: opts.onUnmapped ?? (() => {}),
    sawInit: false,
    sessionStarted: false,
    lastModel: undefined,
    heldCompacted: undefined,
    foregroundTasks: new Set(),
    cronCreateCalls: new Set(),
    errorThisTurn: false,
    noticePayloadKinds: new Set(),
    cronWakeupPending: false,
    manualCompactPending: false,
    reported: new Set(),
    toolNames: new Map(),
    deniedIds: new Set(),
    toolInputs: new Map(),
    inputPending: false,
    line: 0,
    blocks: new BlockIndexer(),
    stream: createStreamState(),
    lastEntryId: undefined,
    live: [],
  };
}

/** Lines dropped on purpose, each with its reason. A key ending in `*` is a prefix. Anything else
 *  unknown becomes a `notice` (every time) and is reported once via onUnmapped. */
export const IGNORED: ReadonlyMap<string, string> = new Map([
  ["system/commands_changed", "the command list is re-read via initialize"],
  ["system/task_updated", "superseded by task_notification"],
  ["system/informational", "CLI chatter with no session content"],
  ["system/session_state_changed", "status comes from turns"],
  ["system/hook_*", "the factory installs no hooks"],
  ["control_response", "answers to our own requests"],
  ["tool_progress", "progress ticks of a running tool: no session content"],
  ["keep_alive", "a heartbeat: no session content"],
  ["auth_status", "authentication is handled at launch"],
  ["command_lifecycle", "only its wakeup flag is read"],
]);
const isIgnored = (key: string) => {
  if (IGNORED.has(key)) return true;
  for (const k of IGNORED.keys())
    if (k.endsWith("*") && key.startsWith(k.slice(0, -1))) return true;
  return false;
};

/** The adapter wrote user input: the next top-level tool result accepts it (see `input_accepted`). */
export function markInputPending(s: MapperState): void {
  s.inputPending = true;
}

const textOf = (content: unknown): string => {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return content
    .map((b: Json) =>
      b?.type === "text"
        ? String(b.text ?? "")
        : b?.type
          ? `[${b.type}${b.tool_name ? ` ${b.tool_name}` : ""}]`
          : "",
    )
    .filter(Boolean)
    .join("\n");
};

const TRACKED_TOOLS = new Set(["Bash", "Monitor", "Agent"]);
/** Tools whose result detail needs their input (a path, the written content, a search mode). */
const DETAIL_TOOLS = new Set(["Edit", "MultiEdit", "Write", "Grep", "Glob"]);
const MAX_TOOL_INPUTS = 200;

const parentOf = (e: Json) =>
  e.parent_tool_use_id ? { parentCallId: String(e.parent_tool_use_id) } : {};

function unmapped(kind: string, line: unknown, s: MapperState): HarnessEvent[] {
  if (!s.reported.has(kind)) {
    s.reported.add(kind);
    s.onUnmapped(kind);
  }
  // The raw payload is kept for the first notice of a type per turn; repeats keep the text only.
  const first = !s.noticePayloadKinds.has(kind);
  s.noticePayloadKinds.add(kind);
  return [
    {
      type: "notice",
      harness: "claude",
      nativeType: kind,
      text: `Claude Code sent an event this view doesn't show \u00b7 ${kind}`,
      level: "info",
      ...(first ? { payload: line } : {}),
    },
  ];
}

function errorOnce(
  s: MapperState,
  source: "api" | "refusal",
  message: string,
  detail?: string,
  code?: string,
): HarnessEvent[] {
  if (s.errorThisTurn) return [];
  s.errorThisTurn = true;
  return [
    {
      type: "error",
      source,
      message,
      ...(detail ? { detail } : {}),
      ...(code ? { code } : {}),
      // #148: Claude gave up on a 401/403, so the token or key is bad: the runtime marks the credential rejected.
      ...(code === "authentication_failed" ? { fix: "credentials" as const } : {}),
    },
  ];
}

const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : undefined);
const field = (o: unknown, k: string): unknown =>
  o && typeof o === "object" ? (o as Json)[k] : undefined;

/** A background task's start, with what its tool call said about it (command, monitor, subagent type). */
function backgroundStarted(e: Json, s: MapperState): HarnessEvent {
  const callId = e.tool_use_id ? String(e.tool_use_id) : undefined;
  const name = callId ? s.toolNames.get(callId) : undefined;
  const input = callId ? s.toolInputs.get(callId) : undefined;
  if (callId) s.toolInputs.delete(callId);
  const taskType = String(e.task_type ?? "unknown");
  let command: string | undefined;
  let commandRedacted: true | undefined;
  let monitor: { persistent?: boolean; timeoutMs?: number } | undefined;
  let subagentType = typeof e.subagent_type === "string" ? e.subagent_type : undefined;
  if (name === "Bash" || name === "Monitor") {
    const c = field(input, "command");
    if (typeof c === "string") command = c;
    else if (name === "Monitor") {
      const url = field(field(input, "ws"), "url");
      if (typeof url === "string") {
        const redacted = redactWsUrl(url);
        if (redacted.url !== "") command = redacted.url;
        if (redacted.redacted) commandRedacted = true;
      }
    }
  }
  if (name === "Monitor") {
    const persistent = field(input, "persistent");
    const timeout = field(input, "timeout_ms");
    monitor = {
      ...(typeof persistent === "boolean" ? { persistent } : {}),
      ...(typeof timeout === "number" ? { timeoutMs: timeout } : {}),
    };
  }
  if (name === "Agent") {
    const t = field(input, "subagent_type");
    if (typeof t === "string") subagentType ??= t;
  }
  return {
    type: "background_task_started",
    taskId: String(e.task_id),
    ...(callId ? { callId } : {}),
    kind: taskKind(taskType, name),
    ...(e.description ? { description: String(e.description) } : {}),
    ...(subagentType ? { subagentType } : {}),
    ...(command !== undefined ? { command } : {}),
    ...(commandRedacted ? { commandRedacted } : {}),
    ...(monitor ? { monitor } : {}),
  };
}

function system(e: Json, s: MapperState): HarnessEvent[] {
  switch (e.subtype) {
    case "init": {
      const out: HarnessEvent[] = [];
      s.sawInit = true;
      s.lastModel = e.model;
      s.errorThisTurn = false;
      s.noticePayloadKinds.clear();
      s.inputPending = false; // the runtime counts turn-start inputs itself
      if (!s.sessionStarted) {
        s.sessionStarted = true;
        out.push({
          type: "session_started",
          sessionId: String(e.session_id),
          model: String(e.model ?? ""),
          cwd: String(e.cwd ?? ""),
          harness: "claude",
          harnessVersion: String(e.claude_code_version ?? ""),
          ...(Array.isArray(e.mcp_servers)
            ? {
                mcpServers: e.mcp_servers.map((m: Json) => ({
                  name: String(m.name ?? ""),
                  status: String(m.status ?? ""),
                })),
              }
            : {}),
        });
      }
      out.push({ type: "turn_started" });
      return out;
    }
    case "status":
      if (e.compact_result === "failed")
        return [
          {
            type: "compact_failed",
            trigger: s.manualCompactPending ? "manual" : "auto",
            error: String(e.compact_error ?? "unknown"),
          },
        ];
      return [];
    case "compact_boundary": {
      const m = e.compact_metadata ?? {};
      s.heldCompacted = {
        type: "compacted",
        trigger: m.trigger === "manual" ? "manual" : "auto",
        preTokens: Number(m.pre_tokens ?? 0),
        postTokens: Number(m.post_tokens ?? 0),
      };
      return [];
    }
    case "permission_denied":
      s.deniedIds.add(String(e.tool_use_id ?? ""));
      return [
        {
          type: "permission_denied",
          toolName: String(e.tool_name ?? ""),
          callId: String(e.tool_use_id ?? ""),
          reasonType: String(e.decision_reason_type ?? ""),
          reason: String(e.decision_reason ?? e.message ?? ""),
        },
      ];
    case "task_started":
      if (e.is_backgrounded !== true) {
        s.foregroundTasks.add(String(e.task_id));
        return [];
      }
      return [backgroundStarted(e, s)];
    case "task_notification": {
      const id = String(e.task_id);
      if (e.tool_use_id) s.blocks.forgetParent(String(e.tool_use_id));
      if (s.foregroundTasks.delete(id)) return [];
      const u = e.usage;
      const usage =
        u && typeof u === "object"
          ? {
              toolUses: num(u.tool_uses),
              tokens: num(u.total_tokens),
              durationMs: num(u.duration_ms),
            }
          : undefined;
      return [
        {
          type: "background_task_finished",
          taskId: id,
          outcome: taskOutcome(String(e.status ?? "unknown")),
          summary: String(e.summary ?? ""),
          // U3 §9.1: a subagent's totals; all three or none.
          ...(usage &&
          usage.toolUses !== undefined &&
          usage.tokens !== undefined &&
          usage.durationMs !== undefined
            ? {
                usage: {
                  toolUses: usage.toolUses,
                  tokens: usage.tokens,
                  durationMs: usage.durationMs,
                },
              }
            : {}),
        },
      ];
    }
    case "thinking_tokens":
      s.live.push(...mapThinkingTokens(e, s.stream));
      return [];
    case "task_progress":
      s.live.push(...mapTaskProgress(e));
      return [];
    case "background_tasks_changed":
      return [
        {
          type: "background_tasks",
          tasks: (Array.isArray(e.tasks) ? e.tasks : []).map((t: Json) => ({
            taskId: String(t.task_id),
            kind: taskKind(String(t.task_type ?? "unknown"), undefined),
            ...(t.description ? { description: String(t.description) } : {}),
            ...(typeof t.ambient === "boolean" ? { ambient: t.ambient } : {}),
            ...(typeof t.awaited === "boolean" ? { awaited: t.awaited } : {}),
          })),
        },
      ];
    case "model_refusal_no_fallback":
      return errorOnce(
        s,
        "refusal",
        e.api_refusal_explanation
          ? String(e.api_refusal_explanation)
          : "The model declined to continue this conversation.",
        e.api_refusal_category ? `category: ${e.api_refusal_category}` : undefined,
      );
    case "model_refusal_fallback":
      return [
        {
          type: "model_fallback",
          message: String(e.message ?? "A fallback model took over"),
        },
      ];
    case "api_retry":
      return [
        {
          type: "retrying",
          attempt: num(e.attempt) ?? 0,
          ...(num(e.max_retries) !== undefined ? { max: num(e.max_retries) } : {}),
          message: String(e.error ?? "Retrying"),
        },
      ];
    default:
      if (isIgnored(`system/${e.subtype}`)) return [];
      return unmapped(`system/${e.subtype}`, e, s);
  }
}

function assistant(e: Json, s: MapperState): HarnessEvent[] {
  const msg = e.message ?? {};
  if (msg.model === "<synthetic>") {
    if (e.local_command_source) return []; // duplicates compact_failed
    if (e.error || msg.stop_reason === "refusal")
      return errorOnce(
        s,
        msg.stop_reason === "refusal" ? "refusal" : "api",
        textOf(msg.content) || String(e.error),
        undefined,
        typeof e.error === "string" ? e.error : undefined,
      );
    return [];
  }
  // Spec §7.5: the anchor is the main thread's own entry, never a subagent's line.
  if (!e.parent_tool_use_id && typeof e.uuid === "string" && e.uuid) s.lastEntryId = e.uuid;
  const out: HarnessEvent[] = [];
  const content: Json[] = Array.isArray(msg.content) ? msg.content : [];
  // U3 §11.1: the reconcile key, counting every block of the message, dropped ones included.
  const id = typeof msg.id === "string" && msg.id ? msg.id : undefined;
  const keyOf = (position: number) =>
    id ? { itemKey: `${id}:${s.blocks.indexFor(id, position)}` } : {};
  content.forEach((b, position) => {
    if (b?.type === "text" && b.text)
      out.push({
        type: "assistant_text",
        text: String(b.text),
        ...keyOf(position),
        ...parentOf(e),
      });
    else if (b?.type === "tool_use") {
      s.toolNames.set(String(b.id), String(b.name));
      out.push({
        type: "tool_call",
        callId: String(b.id),
        name: String(b.name),
        input: b.input ?? {},
        args: claudeArgs(String(b.name), b.input),
        ...keyOf(position),
        ...parentOf(e),
      });
      if (TRACKED_TOOLS.has(String(b.name)) || DETAIL_TOOLS.has(String(b.name))) {
        s.toolInputs.delete(String(b.id)); // re-inserting moves it to the newest end
        s.toolInputs.set(String(b.id), b.input ?? {});
        while (s.toolInputs.size > MAX_TOOL_INPUTS) {
          const oldest = s.toolInputs.keys().next().value;
          if (oldest === undefined) break;
          s.toolInputs.delete(oldest);
        }
      }
      if (b.name === "CronCreate") s.cronCreateCalls.add(String(b.id));
      if (b.name === "CronDelete" && b.input?.id)
        out.push({ type: "cron_deleted", cronId: String(b.input.id) });
    }
    // thinking blocks are dropped (all S0 thinking blocks are empty)
  });
  if (id)
    s.blocks.seeLine(
      id,
      content.length,
      e.parent_tool_use_id ? String(e.parent_tool_use_id) : undefined,
    );
  if (msg.stop_reason === "refusal")
    out.push(...errorOnce(s, "refusal", "The model refused this request."));
  return out;
}

const stripToolUseError = (t: string) => t.replace(/<\/?tool_use_error>/g, "").trim();

function user(e: Json, s: MapperState): HarnessEvent[] {
  if (e.isReplay) return [];
  const content = e.message?.content;
  if (!Array.isArray(content)) return [];
  const out: HarnessEvent[] = [];
  // `tool_use_result` belongs to the line, so it can only be attributed when the line holds one result.
  const single = content.filter((b: Json) => b?.type === "tool_result").length === 1;
  for (const b of content) {
    if (b.type !== "tool_result") continue; // plain user text (interrupt notes, synthetic text) is dropped
    const meta = Array.isArray(e.tool_result_meta)
      ? e.tool_result_meta.find((m: Json) => String(m?.id) === String(b.tool_use_id))
      : undefined;
    const id = String(b.tool_use_id);
    if (meta?.permission_decision?.decision === "reject" && !s.deniedIds.has(id)) {
      s.deniedIds.add(id);
      out.push({
        type: "permission_denied",
        toolName: s.toolNames.get(id) ?? "",
        callId: id,
        reasonType: String(meta.permission_decision.reason_type ?? "rule"),
        reason: stripToolUseError(textOf(b.content)) || "Denied by a permission rule",
      });
    }
    const name = s.toolNames.get(id) ?? "";
    const raw = textOf(b.content);
    const isError = b.is_error === true;
    const detail = single
      ? claudeDetail(name, s.toolInputs.get(id), e.tool_use_result, raw)
      : undefined;
    const shown = name === "Bash" && single ? bashStdout(raw, e.tool_use_result) : raw;
    const text = isError ? stripToolUseError(shown) : shown;
    if (
      !TRACKED_TOOLS.has(name) ||
      (name === "Bash" && !field(e.tool_use_result, "backgroundTaskId"))
    )
      s.toolInputs.delete(id);
    out.push({
      type: "tool_result",
      callId: id,
      isError,
      text,
      ...(detail ? { detail } : {}),
      ...parentOf(e),
    });
    if (s.inputPending && !e.parent_tool_use_id) {
      s.inputPending = false;
      out.push({ type: "input_accepted" });
    }
    const r = e.tool_use_result;
    if (s.cronCreateCalls.has(String(b.tool_use_id)) && r?.id) {
      s.cronCreateCalls.delete(String(b.tool_use_id));
      out.push({
        type: "cron_created",
        cronId: String(r.id),
        recurring: r.recurring === true,
        humanSchedule: String(r.humanSchedule ?? ""),
        nextFireAt: Number(r.nextFireAt ?? 0),
        durable: r.durable === true,
      });
    }
  }
  return out;
}

function usageOf(e: Json, s: MapperState): HarnessEvent {
  const per: Record<string, ModelUsage> = e.model_usage_since_last_result ?? {};
  const cost = Object.values(per).reduce((a, u) => a + (u.costUSD ?? 0), 0);
  const entries = Object.entries(per);
  const sum = (f: keyof ModelUsage) => entries.reduce((a, [, u]) => a + Number(u[f] ?? 0), 0);
  const top = [...entries].sort((a, b) => (b[1].costUSD ?? 0) - (a[1].costUSD ?? 0))[0];
  return {
    type: "usage",
    model: top?.[0] ?? s.lastModel ?? "unknown",
    inputTokens: sum("inputTokens"),
    outputTokens: sum("outputTokens"),
    cachedInputTokens: sum("cacheReadInputTokens"),
    cacheWriteTokens: sum("cacheCreationInputTokens"),
    costUsd: Math.max(0, cost),
    durationMs: Number(e.duration_ms ?? 0),
    ...(typeof e.num_turns === "number" ? { numTurns: e.num_turns } : {}),
  };
}

/** Local commands whose printed text is the `result` (U3 §13.3; the `<synthetic>` assistant line stays dropped). */
const OUTPUT_COMMANDS = new Set<unknown>(["context", "usage", "cost", "stats"]);

function result(e: Json, s: MapperState): HarnessEvent[] {
  if (!s.sawInit) {
    const message =
      Array.isArray(e.errors) && e.errors[0]
        ? String(e.errors[0])
        : "Claude Code exited before starting a session";
    return [{ type: "error", source: s.resumed ? "resume" : "spawn", message }];
  }
  const out: HarnessEvent[] = [];
  for (const d of Array.isArray(e.permission_denials) ? e.permission_denials : []) {
    const id = String(d?.tool_use_id ?? "");
    if (!id || s.deniedIds.has(id)) continue;
    s.deniedIds.add(id);
    out.push({
      type: "permission_denied",
      toolName: String(d.tool_name ?? s.toolNames.get(id) ?? ""),
      callId: id,
      reasonType: "rule",
      reason: "Denied by a permission rule",
    });
  }
  if (e.is_error === true && e.terminal_reason === "api_error")
    out.push(
      ...errorOnce(
        s,
        "api",
        typeof e.result === "string" && e.result ? e.result : "API error",
        undefined,
        // #148: a 401/403 with no earlier `authentication_failed` message is the same failure (as Verify reads it).
        e.api_error_status === 401 || e.api_error_status === 403
          ? "authentication_failed"
          : undefined,
      ),
    );
  if (e.stop_reason === "refusal")
    out.push(...errorOnce(s, "refusal", "The model refused this request."));
  if (OUTPUT_COMMANDS.has(e.local_command) && typeof e.result === "string" && e.result)
    out.push({ type: "command_output", command: String(e.local_command), text: e.result });
  out.push(usageOf(e, s));
  const originKind = e.origin?.kind
    ? String(e.origin.kind)
    : s.cronWakeupPending
      ? "cron"
      : undefined;
  out.push({
    type: "turn_end",
    isError: e.is_error === true,
    ...(e.terminal_reason ? { terminalReason: String(e.terminal_reason) } : {}),
    ...(originKind ? { originKind } : {}),
    ...(e.local_command ? { command: String(e.local_command) } : {}),
    ...(typeof e.api_error_status === "number" ? { apiErrorStatus: e.api_error_status } : {}),
    ...(typeof e.num_turns === "number" ? { numTurns: e.num_turns } : {}),
    // Spec §7.5 (Q89): only a cleanly completed turn is a fork anchor. An error or an interrupt (the CLI can report an
    // abort at a tool boundary as a success with an `aborted_*` reason) records none, so the fork falls back to the
    // last clean turn before it.
    ...(s.lastEntryId &&
    e.is_error !== true &&
    (e.terminal_reason === undefined || e.terminal_reason === "completed")
      ? { endEntryId: s.lastEntryId }
      : {}),
  });
  s.lastEntryId = undefined;
  s.cronWakeupPending = false;
  s.toolInputs.clear();
  if (e.local_command === "compact") s.manualCompactPending = false;
  s.blocks.reset();
  s.stream = createStreamState();
  return out;
}

export interface MappedLine {
  events: HarnessEvent[];
  live: LiveEvent[];
}

/**
 * Maps one stdout line. `lineNo` is its stdout line number (the process counts them); without it,
 * the mapper counts calls. Live events are stamped with it; persisted events are returned as is.
 */
export function mapLine(line: unknown, s: MapperState, lineNo?: number): MappedLine {
  s.line = lineNo ?? s.line + 1;
  s.live = [];
  const e = (line ?? {}) as Json;
  const out: HarnessEvent[] = [];
  const stamped = () => s.live.map((l): LiveEvent => ({ ...l, line: s.line }));
  if (s.heldCompacted) {
    const held = s.heldCompacted;
    s.heldCompacted = undefined;
    if (e.type === "user" && e.isSynthetic === true && !e.isReplay) {
      const summary = textOf(e.message?.content);
      out.push(summary ? { ...held, summary } : held);
      return { events: out, live: [] };
    }
    out.push(held);
  }
  switch (e.type) {
    case "system":
      out.push(...system(e, s));
      break;
    case "assistant":
      out.push(...assistant(e, s));
      break;
    case "user":
      out.push(...user(e, s));
      break;
    case "result":
      out.push(...result(e, s));
      break;
    case "rate_limit_event": {
      // Every rate_limit_event reports status; only `rejected` pauses (S5).
      const i = e.rate_limit_info ?? {};
      if (i.status !== "allowed" && i.status !== "allowed_warning" && i.status !== "rejected")
        break;
      // Absent stays absent on the status (stored as NULL), never an invented value.
      const rateLimitType = typeof i.rateLimitType === "string" ? i.rateLimitType : undefined;
      // The CLI reports utilization and resetsAt per window; top-level values win when present.
      const win = rateLimitType ? i.unifiedWindows?.[rateLimitType] : undefined;
      const utilization = typeof i.utilization === "number" ? i.utilization : win?.utilization;
      const resetsAt = i.resetsAt ?? win?.resetsAt;
      out.push({
        type: "rate_limit_status",
        status: i.status,
        ...(rateLimitType ? { rateLimitType } : {}),
        ...(typeof utilization === "number" ? { utilization } : {}),
        ...(typeof resetsAt === "number" ? { resetsAt } : {}),
      });
      if (i.status === "rejected")
        out.push({
          type: "rate_limited",
          status: "rejected",
          resetsAt: Number(resetsAt ?? 0),
          rateLimitType: rateLimitType ?? "unknown",
          ...(typeof utilization === "number" ? { utilization } : {}),
        });
      break;
    }
    case "command_lifecycle":
      if (e.state === "started" && e.wakeup_source) s.cronWakeupPending = true;
      break;
    case "stream_event":
      s.live.push(...mapStreamEvent(e, s.stream));
      break;
    default: {
      const kind = typeof e.type === "string" ? e.type : "unknown";
      if (!isIgnored(kind)) out.push(...unmapped(kind, e, s));
    }
  }
  return { events: out, live: stamped() };
}

/** End of stream: emit a compacted event still waiting for its summary. */
export function flushMapper(s: MapperState): HarnessEvent[] {
  const held = s.heldCompacted;
  s.heldCompacted = undefined;
  return held ? [held] : [];
}
