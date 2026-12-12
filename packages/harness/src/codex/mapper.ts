import {
  CODEX_IGNORED,
  type HarnessEvent,
  type Op,
  type ToolArgs,
  type ToolDetail,
} from "@open-factory/shared";
import type { z } from "zod";
import { boundedHunk, boundedHunks } from "../detail-bounds.ts";
import type { LiveEvent, LiveEventBody } from "../live.ts";
import { hunksFromAdd, hunksFromDelete, hunksFromUpdate } from "./hunks.ts";
import type { ServerNotification } from "./protocol/ServerNotification.ts";
import { unwrapShell } from "./unwrap.ts";
import * as W from "./wire.ts";

/** One open tool call: the call an `item/completed` (or the turn's end, F8) still owes a result. */
interface OpenItem {
  op: Op;
  parentCallId?: string;
}

export interface CodexMapperState {
  /** The agent's own thread: set by the driver, else the first thread a notification names (children are registered
   *  by the parent's `subAgentActivity` before their first event, F10). */
  ownThreadId: string | undefined;
  activeTurnId: string | undefined;
  /** Child thread id → the `subagent` call it nests under. */
  childThreads: Map<string, string>;
  /** Item id → the call still waiting for its result. */
  openItems: Map<string, OpenItem>;
  /** The own thread's `total` usage when the active turn started. */
  usageAtTurnStart: W.Breakdown;
}

export interface CodexMapper {
  /** Maps one server notification; `line` is its stdout line (stamped on live events). */
  map(msg: ServerNotification, line: number): { events: HarnessEvent[]; live: LiveEvent[] };
  /**
   * Ends the active turn without Codex's `turn/completed` (the driver's interrupt or exit path): a result for every
   * open call, then `turn_end`. Nothing when no turn is open.
   */
  closeTurn(reason: "interrupted" | "failed" | "completed"): HarnessEvent[];
  /** The driver's thread (from `thread/start` / `thread/resume`) and its model, when known. */
  setThread(threadId: string, model?: string): void;
  /** The driver asked for a compaction: the next one is `manual`. */
  markCompactPending(): void;
  /** The compaction request failed: nothing was started, so the flag must not leak onto a later, automatic one. */
  clearCompactPending(): void;
  /** MCP server startup statuses so far (`mcpServer/startupStatus/updated`), for `session_started`. */
  mcpServers(): { name: string; status: string }[];
  readonly state: Readonly<CodexMapperState>;
}

const ZERO: W.Breakdown = {
  totalTokens: 0,
  inputTokens: 0,
  cachedInputTokens: 0,
  cacheWriteInputTokens: 0,
  outputTokens: 0,
  reasoningOutputTokens: 0,
};
const KEYS = Object.keys(ZERO) as (keyof W.Breakdown)[];
const combine = (a: W.Breakdown, b: W.Breakdown, sign: 1 | -1): W.Breakdown =>
  Object.fromEntries(KEYS.map((k) => [k, a[k] + sign * b[k]])) as W.Breakdown;

const UNSHOWN = (type: string) => `Codex sent an event this view doesn't show · ${type}`;
const STILL_RUNNING = "Codex subagent still running after the turn; its later output is not shown";
const SPEND_LIMITS = new Set([
  "apiKeySpendLimitExceeded",
  "projectSpendLimitExceeded",
  "organizationSpendLimitExceeded",
]);
const RATE_LIMITS = new Set(["rateLimitExceeded", "usageLimitExceeded"]);

/** A known method or item whose fields didn't parse (thrown by `need`, caught in `map`). */
class WireError {
  constructor(
    readonly nativeType: string,
    readonly issue: string,
    readonly itemId?: string,
  ) {}
}

function need<S extends z.ZodType>(schema: S, params: unknown, nativeType: string): z.infer<S> {
  const r = schema.safeParse(params);
  if (!r.success) throw new WireError(nativeType, W.issueOf(r.error));
  return r.data;
}

type Route =
  | { kind: "own" }
  | { kind: "child"; parentCallId: string }
  /** A child whose parent turn has ended: its later output is not shown (spec §12.4). */
  | { kind: "dropped" }
  | { kind: "other" };

/** The quote-free, single-spaced form a command and Codex's re-joined actions are compared in. */
const plain = (s: string) => s.replace(/['"]/g, "").replace(/\s+/g, " ").trim();

/**
 * The operation of a `commandExecution` (spec §10.3). Codex's `commandActions` are a best-effort parse that can leave
 * parts out (main line 77 drops the `echo` of `echo spike-ok && ls -a`), so a command is a read or a search only when
 * its actions, in order, are the whole command; anything else stays a shell call, which shows the command as written.
 */
function commandArgs(command: string, actions: W.CommandAction[]): ToolArgs {
  const shell: ToolArgs = { op: "shell", command };
  const parts = command
    .split(/&&|\|\||;|\|/)
    .map(plain)
    .filter(Boolean);
  const whole =
    actions.length > 0 &&
    parts.length === actions.length &&
    parts.every((p, i) => p === plain(actions[i]?.command ?? ""));
  if (!whole) return shell;
  if (actions.every((a) => a.type === "read")) {
    const paths = new Set(actions.map((a) => a.path));
    const [path] = paths;
    return paths.size === 1 && path ? { op: "read", path } : shell;
  }
  if (actions.every((a) => a.type === "search" || a.type === "listFiles")) {
    const pattern = actions.find((a) => a.type === "search" && a.query)?.query;
    const path = actions.find((a) => a.path)?.path;
    return {
      op: "search",
      ...(pattern ? { pattern } : {}),
      ...(path ? { path } : {}),
      mode: actions.some((a) => a.type === "search") ? "content" : "files",
    };
  }
  return shell;
}

type FileChange = W.Item<"fileChange">["changes"][number];
const changeOf = (c: FileChange) =>
  c.kind.type === "add"
    ? { change: "create" as const }
    : c.kind.type === "delete"
      ? { change: "delete" as const }
      : c.kind.move_path
        ? { change: "move" as const, movePath: c.kind.move_path }
        : { change: "update" as const };
/** A change's hunks, cut to the detail cap as Claude's are (spec §9.1): `partial` when some were dropped. */
const hunksOf = (c: FileChange) =>
  c.kind.type === "add"
    ? boundedHunk(hunksFromAdd(c.diff)[0])
    : c.kind.type === "delete"
      ? boundedHunk(hunksFromDelete(c.diff)[0])
      : boundedHunks(hunksFromUpdate(c.diff));

/** The last segment of a subagent's path (`/root/two_plus_two` → `two_plus_two`). */
const agentName = (agentPath: string) => agentPath.split("/").filter(Boolean).at(-1) ?? agentPath;

/** A call's neutral form: what `tool_call` and the live `tool_start` say. */
interface Call {
  op: Op;
  name: string;
  args: ToolArgs;
  target?: string;
  create?: true;
}

function callOf(item: W.AnyItem): Call | undefined {
  switch (item.type) {
    case "commandExecution": {
      const command = unwrapShell(item.command);
      const args = commandArgs(command, item.commandActions);
      const target =
        args.op === "read"
          ? args.path
          : args.op === "search"
            ? (args.pattern ?? args.path ?? command)
            : command;
      return { op: args.op, name: item.type, args, target };
    }
    case "fileChange": {
      const files = item.changes.map((c) => ({ path: c.path, ...changeOf(c) }));
      const created = item.changes.length > 0 && item.changes.every((c) => c.kind.type === "add");
      return {
        op: "edit",
        name: item.type,
        args: { op: "edit", files },
        ...(files[0] ? { target: files[0].path } : {}),
        ...(created ? { create: true as const } : {}),
      };
    }
    case "mcpToolCall":
      return {
        op: "mcp",
        name: item.type,
        args: { op: "mcp", server: item.server, tool: item.tool, arguments: item.arguments },
        target: `${item.server} · ${item.tool}`,
      };
    case "dynamicToolCall":
      return { op: "other", name: item.tool, args: { op: "other" } };
    case "webSearch":
      return {
        op: "web",
        name: item.type,
        args: { op: "web", ...(item.query ? { query: item.query } : {}) },
        ...(item.query ? { target: item.query } : {}),
      };
    case "imageView":
      return {
        op: "read",
        name: item.type,
        args: { op: "read", path: item.path },
        target: item.path,
      };
    case "subAgentActivity":
      return {
        op: "subagent",
        name: item.type,
        args: {
          op: "subagent",
          description: agentName(item.agentPath),
          ...(item.model ? { model: item.model } : {}),
        },
      };
    default:
      return undefined;
  }
}

/** A finished item's result fields (`callId` and `parentCallId` are added by the caller). */
function resultOf(
  item: W.AnyItem,
  op: Op,
): { isError: boolean; text: string; detail?: ToolDetail } | undefined {
  switch (item.type) {
    case "commandExecution": {
      const failed = item.status !== "completed" || (item.exitCode != null && item.exitCode !== 0);
      return {
        isError: failed,
        text: item.aggregatedOutput ?? "",
        // Codex merges stdout and stderr into one output: there is no stderr to split out.
        ...(op === "shell"
          ? {
              detail: {
                op: "shell",
                ...(item.exitCode != null ? { exitCode: item.exitCode } : {}),
              },
            }
          : {}),
      };
    }
    case "fileChange":
      return {
        isError: item.status !== "completed",
        text:
          item.status === "completed"
            ? ""
            : item.status === "declined"
              ? "Codex declined this change."
              : "The change failed.",
        detail: {
          op: "edit",
          files: item.changes.map((c) => ({ path: c.path, ...changeOf(c), ...hunksOf(c) })),
        },
      };
    case "mcpToolCall": {
      const text = (item.result?.content ?? [])
        .map((c) => (c && typeof c === "object" && "text" in c ? String(c.text) : ""))
        .filter(Boolean)
        .join("\n");
      const structured = item.result?.structuredContent;
      return {
        isError: item.error != null || item.status === "failed",
        text: item.error?.message ?? text,
        detail: { op: "mcp", ...(structured != null ? { structured } : {}) },
      };
    }
    case "dynamicToolCall":
      return {
        isError: item.success === false || item.status === "failed",
        text: (item.contentItems ?? [])
          .map((c) => c.text ?? "")
          .filter(Boolean)
          .join("\n"),
      };
    case "webSearch":
      return { isError: false, text: "" };
    case "imageView":
      return { isError: false, text: "", detail: { op: "read", image: {} } };
    default:
      return undefined;
  }
}

/** `codexErrorInfo` is a string code or a one-key object (`{responseStreamDisconnected: {…}}`). */
function codeOf(info: unknown): string | undefined {
  if (typeof info === "string") return info;
  if (info && typeof info === "object") return Object.keys(info)[0];
  return undefined;
}

/** A connection-level code carrying a 401 or 403 status: a bad or unauthorised key, the same as `unauthorized`. */
function isAuthStatus(info: unknown, code: string): boolean {
  const detail = (info as Record<string, unknown> | null)?.[code];
  const status =
    detail && typeof detail === "object"
      ? (detail as { httpStatusCode?: unknown }).httpStatusCode
      : undefined;
  return status === 401 || status === 403;
}

/** A final (not retried) error, by its code (spec §8.3). */
function errorEvents(err: W.TurnError): HarnessEvent[] {
  const code = codeOf(err.codexErrorInfo);
  const base = {
    type: "error" as const,
    source: "api" as const,
    message: err.message,
    ...(err.additionalDetails ? { detail: err.additionalDetails } : {}),
  };
  if (code === "unauthorized" || (code && isAuthStatus(err.codexErrorInfo, code)))
    return [{ ...base, code: "auth", fix: "credentials" }];
  if (code && SPEND_LIMITS.has(code)) return [{ ...base, code, fix: "credentials" }];
  if (code && RATE_LIMITS.has(code))
    // An API key's limits carry no reset time: the runtime's fallback applies.
    return [
      { type: "rate_limited", status: "rejected", resetsAt: 0, rateLimitType: code },
      { ...base, code },
    ];
  return [{ ...base, ...(code ? { code } : {}) }];
}

const PLAN_STATUS = {
  pending: "pending",
  inProgress: "in_progress",
  completed: "completed",
} as const;

/**
 * The Codex app-server mapper (spec §10, §12.4): notifications in, neutral events out. Pure: no I/O and no clock. The
 * agent's own thread drives turns; a child thread's items nest under its `subagent` call and its turns are ignored.
 */
export function createCodexMapper(opts: { onUnmapped?: (type: string) => void } = {}): CodexMapper {
  const onUnmapped = opts.onUnmapped ?? (() => {});
  const state: CodexMapperState = {
    ownThreadId: undefined,
    activeTurnId: undefined,
    childThreads: new Map(),
    openItems: new Map(),
    usageAtTurnStart: ZERO,
  };
  let model: string | undefined;
  /** The own thread's latest `total`, and the latest `last.totalTokens` (the context size). */
  let lastTotal = ZERO;
  let lastContext = 0;
  /** Children's usage reports: each child's latest total, and what they added during the active turn. */
  const childTotals = new Map<string, W.Breakdown>();
  let childUsage = ZERO;
  /** Each child's latest agent message: its final text when it completes. */
  const childText = new Map<string, string>();
  /** Children of ended turns (spec §12.4: later output is not shown). */
  const droppedThreads = new Set<string>();
  let lastClosedTurnId: string | undefined;
  let retryAttempt = 0;
  let errorThisTurn = false;
  let compactPending = false;
  /** The turn `thread/compact/start` runs in: its end is the compact's (`command: "compact"`), as Claude's is. */
  let compactTurnId: string | undefined;
  const compactedTurns = new Set<string>();
  /** A compaction waits for the next usage report, which gives its token count after. */
  let heldCompacted: Extract<HarnessEvent, { type: "compacted" }> | undefined;
  /** Items that already emitted their call, or their notice (malformed, or of a type with no mapping). */
  const called = new Set<string>();
  /** Calls whose result a turn's close already emitted: a late `item/completed` adds no second one. */
  const closedCalls = new Set<string>();
  const noticed = new Set<string>();
  const reported = new Set<string>();
  /** Native types whose payload this turn's notice already kept (later ones keep the text only). */
  const payloadKinds = new Set<string>();
  const mcp = new Map<string, string>();
  let live: LiveEventBody[] = [];

  function notice(
    nativeType: string,
    payload: unknown,
    issue?: string,
  ): Extract<HarnessEvent, { type: "notice" }> {
    if (!reported.has(nativeType)) {
      reported.add(nativeType);
      onUnmapped(nativeType);
    }
    const first = !payloadKinds.has(nativeType);
    payloadKinds.add(nativeType);
    const kept = issue
      ? { issue, ...(first ? { params: payload } : {}) }
      : first
        ? payload
        : undefined;
    return said(nativeType, UNSHOWN(nativeType), "info", kept);
  }

  /** A notice with its own text (a warning, a closed subagent): mapped, so never reported as unmapped. */
  function said(
    nativeType: string,
    text: string,
    level: "info" | "warning",
    payload?: unknown,
  ): Extract<HarnessEvent, { type: "notice" }> {
    return {
      type: "notice",
      harness: "codex",
      nativeType,
      text,
      level,
      ...(payload !== undefined ? { payload } : {}),
    };
  }

  function route(threadId: string): Route {
    if (
      state.ownThreadId === undefined &&
      !state.childThreads.has(threadId) &&
      !droppedThreads.has(threadId)
    )
      state.ownThreadId = threadId;
    if (threadId === state.ownThreadId) return { kind: "own" };
    const parentCallId = state.childThreads.get(threadId);
    if (parentCallId !== undefined) return { kind: "child", parentCallId };
    if (droppedThreads.has(threadId)) return { kind: "dropped" };
    return { kind: "other" };
  }

  function flushCompacted(postTokens: number): HarnessEvent[] {
    const held = heldCompacted;
    heldCompacted = undefined;
    return held ? [{ ...held, postTokens }] : [];
  }

  function compaction(turnId: string) {
    if (compactedTurns.has(turnId)) return;
    compactedTurns.add(turnId);
    heldCompacted = {
      type: "compacted",
      trigger: compactPending ? "manual" : "auto",
      preTokens: lastContext,
      postTokens: 0,
    };
    compactPending = false;
  }

  function usageEvent(durationMs: number): HarnessEvent {
    const d = combine(combine(lastTotal, state.usageAtTurnStart, -1), childUsage, 1);
    const n = (k: keyof W.Breakdown) => Math.max(0, d[k]);
    return {
      type: "usage",
      model: model ?? "unknown",
      // #248: unlike Claude, a Codex row shows what OpenAI bills. Codex's input includes the cached tokens and the
      // cache-written ones, and the written ones are just the uncached input: input = cached + write + a few (3 in
      // almost every recorded gpt-6-luna breakdown). OpenAI bills that input at the input rate with no write premium,
      // so input is everything not cached, and there is no cache write.
      inputTokens: Math.max(0, n("inputTokens") - n("cachedInputTokens")),
      cachedInputTokens: n("cachedInputTokens"),
      // Reasoning tokens are part of the output; `reasoningTokens` says how many.
      outputTokens: n("outputTokens"),
      reasoningTokens: n("reasoningOutputTokens"),
      costUsd: null,
      durationMs,
    };
  }

  /** A result for every open call (F8), oldest first, by how the turn ended. */
  function closeOpen(reason: "interrupted" | "failed" | "completed"): HarnessEvent[] {
    const out: HarnessEvent[] = [];
    for (const [callId, o] of state.openItems) {
      closedCalls.add(callId);
      const parent = o.parentCallId ? { parentCallId: o.parentCallId } : {};
      if (reason === "completed") {
        if (o.op === "subagent") {
          out.push({
            type: "tool_result",
            callId,
            isError: false,
            text: "",
            detail: { op: "subagent", async: true },
            ...parent,
          });
          out.push(said("subAgentActivity", STILL_RUNNING, "info"));
        } else out.push({ type: "tool_result", callId, isError: false, text: "", ...parent });
      } else
        out.push({
          type: "tool_result",
          callId,
          isError: true,
          text: "",
          ...(reason === "interrupted" && o.op === "shell"
            ? { detail: { op: "shell" as const, interrupted: true } }
            : {}),
          ...parent,
        });
    }
    state.openItems.clear();
    return out;
  }

  function finish(
    reason: "interrupted" | "failed" | "completed",
    durationMs?: number,
  ): HarnessEvent[] {
    const out = closeOpen(reason);
    out.push(...flushCompacted(0));
    if (durationMs !== undefined) out.push(usageEvent(durationMs));
    const command =
      compactTurnId !== undefined && compactTurnId === state.activeTurnId
        ? { command: "compact" }
        : {};
    // The requested compaction's turn is over: a flag still set (it reported no compaction) can't leak onward.
    if (compactTurnId !== undefined) compactPending = false;
    compactTurnId = undefined;
    // Spec §7.5 (Q89): the fork anchor is the turn id, and only a completed turn is one (its rollout has the
    // `task_complete` the Codex cut keys on). An interrupted or failed turn records none.
    const anchor =
      reason === "completed" && state.activeTurnId !== undefined
        ? { endEntryId: state.activeTurnId }
        : {};
    out.push(
      reason === "completed"
        ? { type: "turn_end", isError: false, ...command, ...anchor }
        : reason === "interrupted"
          ? { type: "turn_end", isError: true, terminalReason: "aborted", ...command }
          : { type: "turn_end", isError: true, ...command },
    );
    lastClosedTurnId = state.activeTurnId;
    state.activeTurnId = undefined;
    for (const child of state.childThreads.keys()) droppedThreads.add(child);
    state.childThreads.clear();
    childText.clear();
    return out;
  }

  function startTurn(turnId: string): HarnessEvent[] {
    // A turn that never reported its end is closed first, so its open calls don't dangle.
    const out = state.activeTurnId !== undefined ? finish("failed") : [];
    state.activeTurnId = turnId;
    // The driver flags the compact just before `thread/compact/start`, so the next own turn is the compaction's.
    if (compactPending) compactTurnId = turnId;
    state.usageAtTurnStart = lastTotal;
    childUsage = ZERO;
    retryAttempt = 0;
    errorThisTurn = false;
    compactedTurns.clear();
    payloadKinds.clear();
    out.push({ type: "turn_started" });
    return out;
  }

  function emitCall(item: W.AnyItem, raw: unknown, r: Route, call: Call): HarnessEvent[] {
    called.add(item.id);
    const parentCallId = r.kind === "child" ? r.parentCallId : undefined;
    state.openItems.set(item.id, { op: call.op, ...(parentCallId ? { parentCallId } : {}) });
    if (r.kind === "own")
      live.push({
        type: "tool_start",
        itemKey: item.id,
        callId: item.id,
        op: call.op,
        name: call.name,
        ...(call.target !== undefined ? { target: call.target } : {}),
        ...(call.create ? { create: true as const } : {}),
      });
    return [
      {
        type: "tool_call",
        callId: item.id,
        name: call.name,
        input: raw,
        args: call.args,
        itemKey: item.id,
        ...(parentCallId ? { parentCallId } : {}),
      },
    ];
  }

  /** A subagent's end (`subAgentActivity` completed or interrupted), on whichever notification brings it first. */
  function subagentEnd(item: W.Item<"subAgentActivity">): HarnessEvent[] {
    const callId = state.childThreads.get(item.agentThreadId);
    const open = callId !== undefined ? state.openItems.get(callId) : undefined;
    if (callId === undefined || !open) return [];
    state.openItems.delete(callId);
    return [
      {
        type: "tool_result",
        callId,
        isError: item.kind !== "completed",
        text: childText.get(item.agentThreadId) ?? "",
        ...(item.kind === "completed" ? { detail: { op: "subagent" as const } } : {}),
        ...(open.parentCallId ? { parentCallId: open.parentCallId } : {}),
      },
    ];
  }

  function onItem(method: string, params: unknown): HarnessEvent[] {
    const p = need(W.itemNotificationSchema, params, method);
    const raw = p.item;
    if (noticed.has(raw.id)) return [];
    const r = route(p.threadId);
    if (r.kind === "dropped") return [];
    if (r.kind === "other") return [notice(method, params)];
    const schema = (W.itemSchemas as Record<string, z.ZodType>)[raw.type];
    if (!schema) {
      noticed.add(raw.id);
      return [notice(raw.type, params)];
    }
    const parsed = schema.safeParse(raw);
    if (!parsed.success) {
      noticed.add(raw.id);
      return [notice(raw.type, params, W.issueOf(parsed.error))];
    }
    const item = { ...(parsed.data as object), type: raw.type } as W.AnyItem;
    const own = r.kind === "own";
    const parent = r.kind === "child" ? { parentCallId: r.parentCallId } : {};
    const started = method === "item/started";

    switch (item.type) {
      case "userMessage":
        return []; // the driver matches it to its input (`input_accepted`, by `clientId`)
      case "agentMessage":
        if (started) {
          if (own) live.push({ type: "text_start", itemKey: item.id });
          return [];
        }
        if (!own) childText.set(p.threadId, item.text);
        if (!item.text) {
          if (own) live.push({ type: "message_stop", itemKeyPrefix: item.id });
          return [];
        }
        return [{ type: "assistant_text", text: item.text, itemKey: item.id, ...parent }];
      case "reasoning":
        if (own) live.push(started ? { type: "thinking_start" } : { type: "thinking_stop" });
        return [];
      case "contextCompaction":
        if (own && !started) compaction(p.turnId);
        return [];
      case "sleep":
        if (!own || called.has(item.id)) return [];
        called.add(item.id);
        return [{ type: "waiting", reason: "sleep", durationMs: item.durationMs }];
      case "collabAgentToolCall":
        if (!own || called.has(item.id)) return [];
        called.add(item.id);
        if (item.tool === "wait") return [{ type: "waiting", reason: "subagents" }];
        return [notice(`collabAgentToolCall/${item.tool}`, params)];
      case "subAgentActivity":
        if (item.kind === "completed" || item.kind === "interrupted") return subagentEnd(item);
        if (item.kind !== "started") {
          if (called.has(item.id)) return [];
          called.add(item.id);
          return [notice(`subAgentActivity/${item.kind}`, params)];
        }
        if (called.has(item.id)) return [];
        state.childThreads.set(item.agentThreadId, item.id);
        return emitCall(item, raw, r, callOf(item) as Call);
      default: {
        const call = callOf(item) as Call;
        if (closedCalls.has(item.id)) return [];
        const out = called.has(item.id) ? [] : emitCall(item, raw, r, call);
        if (started) return out;
        const result = resultOf(item, state.openItems.get(item.id)?.op ?? call.op);
        state.openItems.delete(item.id);
        if (result) out.push({ type: "tool_result", callId: item.id, ...result, ...parent });
        return out;
      }
    }
  }

  function onTurn(method: string, params: unknown): HarnessEvent[] {
    const p = need(W.turnNotificationSchema, params, method);
    const r = route(p.threadId);
    if (r.kind === "other") return [notice(method, params)];
    // F10: a child's turn/started and turn/completed are never the agent's turn.
    if (r.kind !== "own") return [];
    if (method === "turn/started")
      return state.activeTurnId === p.turn.id ? [] : startTurn(p.turn.id);
    // A turn the driver already closed (closeTurn) reports nothing more.
    if (state.activeTurnId !== p.turn.id && p.turn.id === lastClosedTurnId) return [];
    const reason =
      p.turn.status === "interrupted"
        ? "interrupted"
        : p.turn.status === "failed"
          ? "failed"
          : "completed";
    const out: HarnessEvent[] = [];
    if (reason === "failed" && !errorThisTurn && p.turn.error)
      out.push(...errorEvents(p.turn.error));
    out.push(...finish(reason, p.turn.durationMs ?? 0));
    if (state.activeTurnId === undefined) lastClosedTurnId = p.turn.id;
    return out;
  }

  const handlers: Record<string, (params: unknown, method: string) => HarnessEvent[]> = {
    "turn/started": (params, method) => onTurn(method, params),
    "turn/completed": (params, method) => onTurn(method, params),
    "item/started": (params, method) => onItem(method, params),
    "item/completed": (params, method) => onItem(method, params),
    "thread/started": (params, method) => {
      const p = need(W.threadStartedSchema, params, method);
      if (route(p.thread.id).kind === "own" && p.thread.model) model = p.thread.model;
      return [];
    },
    "item/agentMessage/delta": (params, method) => {
      const p = need(W.agentMessageDeltaSchema, params, method);
      const r = route(p.threadId);
      if (r.kind === "other") return [notice(method, params)];
      if (r.kind === "own" && p.delta)
        live.push({ type: "text_delta", itemKey: p.itemId, text: p.delta });
      return [];
    },
    "item/reasoning/summaryTextDelta": (params, method) => thinking(params, method),
    "item/reasoning/textDelta": (params, method) => thinking(params, method),
    "item/reasoning/summaryPartAdded": (params, method) => thinking(params, method),
    "thread/tokenUsage/updated": (params, method) => {
      const p = need(W.tokenUsageSchema, params, method);
      const r = route(p.threadId);
      if (r.kind === "other") return [notice(method, params)];
      if (r.kind === "child") {
        const prev = childTotals.get(p.threadId) ?? ZERO;
        childUsage = combine(childUsage, combine(p.tokenUsage.total, prev, -1), 1);
        childTotals.set(p.threadId, p.tokenUsage.total);
      }
      if (r.kind !== "own") return [];
      lastTotal = p.tokenUsage.total;
      lastContext = p.tokenUsage.last.totalTokens;
      return flushCompacted(lastContext);
    },
    error: (params, method) => {
      const p = need(W.errorSchema, params, method);
      const r = route(p.threadId);
      if (r.kind === "dropped") return [];
      if (r.kind !== "own") {
        // A child's failure is its own: shown, but it neither retries nor fails the agent's turn.
        if (p.willRetry) return [];
        return [said(method, p.error.message, "warning", params)];
      }
      if (p.willRetry) {
        retryAttempt += 1;
        // The message's own n/m: `max` is per phase (WebSocket, then the HTTPS fallback).
        const nm = /(\d+)\/(\d+)/.exec(p.error.message);
        const attempt = nm ? Number(nm[1]) : retryAttempt;
        const max = nm ? Number(nm[2]) : undefined;
        return [
          {
            type: "retrying",
            attempt,
            ...(max !== undefined && attempt <= max ? { max } : {}),
            message: p.error.message,
          },
        ];
      }
      errorThisTurn = true;
      return errorEvents(p.error);
    },
    "thread/compacted": (params, method) => {
      const p = need(W.threadCompactedSchema, params, method);
      if (route(p.threadId).kind === "own") compaction(p.turnId);
      return [];
    },
    "turn/plan/updated": (params, method) => {
      const p = need(W.planUpdatedSchema, params, method);
      if (route(p.threadId).kind !== "own") return [];
      return [
        {
          type: "plan_updated",
          steps: p.plan.map((s) => ({ text: s.step, status: PLAN_STATUS[s.status] })),
        },
      ];
    },
    "model/rerouted": (params, method) => {
      const p = need(W.modelReroutedSchema, params, method);
      if (route(p.threadId).kind !== "own") return [];
      model = p.toModel;
      return [
        {
          type: "model_fallback",
          message: `Codex switched this turn from ${p.fromModel} to ${p.toModel} (${p.reason}).`,
        },
      ];
    },
    "account/rateLimits/updated": (params, method) => {
      const p = need(W.rateLimitsSchema, params, method).rateLimits;
      const windows = [p.primary, p.secondary].filter((w) => w != null);
      const top = windows.sort((a, b) => b.usedPercent - a.usedPercent)[0];
      const reached = p.rateLimitReachedType ?? undefined;
      // A sparse update with neither window nor a reached limit says nothing new.
      if (!top && !reached) return [];
      const utilization = top ? { utilization: top.usedPercent / 100 } : {};
      const out: HarnessEvent[] = [
        {
          type: "rate_limit_status",
          status: reached ? "rejected" : "allowed",
          ...utilization,
          ...(top?.resetsAt != null ? { resetsAt: top.resetsAt } : {}),
        },
      ];
      if (reached)
        out.push({
          type: "rate_limited",
          status: "rejected",
          resetsAt: top?.resetsAt ?? 0,
          rateLimitType: reached,
          ...utilization,
        });
      return out;
    },
    warning: (params, method) => {
      const p = need(W.warningSchema, params, method);
      return [said(method, p.message, "warning", params)];
    },
    configWarning: (params, method) => {
      const p = need(W.configWarningSchema, params, method);
      return [said(method, p.summary, "warning", params)];
    },
    "mcpServer/startupStatus/updated": (params, method) => {
      const p = need(W.mcpStatusSchema, params, method);
      mcp.set(p.name, p.status);
      return [];
    },
  };

  function thinking(params: unknown, method: string): HarnessEvent[] {
    const p = need(W.reasoningDeltaSchema, params, method);
    if (route(p.threadId).kind === "own") live.push({ type: "thinking_start" });
    return [];
  }

  return {
    state,
    map(msg, line) {
      live = [];
      let events: HarnessEvent[];
      const env = W.notificationSchema.safeParse(msg);
      if (!env.success) events = [notice("unknown", msg, W.issueOf(env.error))];
      else {
        const { method, params } = env.data;
        if (method === "thread/settings/updated") {
          // Ignored (housekeeping), but the model it names is the one usage reports.
          const p = W.threadSettingsSchema.safeParse(params);
          const own = state.ownThreadId;
          if (
            p.success &&
            p.data.threadSettings.model &&
            (own === undefined || own === p.data.threadId)
          )
            model = p.data.threadSettings.model;
        }
        const handler = handlers[method];
        if (Object.hasOwn(CODEX_IGNORED, method)) events = [];
        else if (!handler) events = [notice(method, params)];
        else
          try {
            events = handler(params, method);
          } catch (err) {
            if (!(err instanceof WireError)) throw err;
            live = [];
            events = [notice(err.nativeType, params, err.issue)];
            // A malformed own turn/completed must still end the turn, or the agent stays Working.
            if (
              method === "turn/completed" &&
              state.activeTurnId !== undefined &&
              (params as { threadId?: unknown } | null)?.threadId === state.ownThreadId
            )
              events.push(...finish("failed"));
          }
      }
      return { events, live: live.map((l): LiveEvent => ({ ...l, line })) };
    },
    closeTurn(reason) {
      if (state.activeTurnId === undefined && state.openItems.size === 0) return [];
      return finish(reason);
    },
    setThread(threadId, m) {
      state.ownThreadId = threadId;
      if (m) model = m;
    },
    markCompactPending() {
      compactPending = true;
    },
    clearCompactPending() {
      compactPending = false;
    },
    mcpServers: () => [...mcp].map(([name, status]) => ({ name, status })),
  };
}
