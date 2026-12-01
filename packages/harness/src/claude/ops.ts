import type {
  Hunk,
  Op,
  PlanStep,
  SearchResult,
  TaskKind,
  ToolArgs,
  ToolDetail,
} from "@open-factory/shared";
import { toolDetailSchema } from "@open-factory/shared";
import { parseNumbered } from "./read-result.ts";
import { parseSearch, type SearchMode } from "./search-result.ts";

// biome-ignore lint/suspicious/noExplicitAny: tool inputs and results are parsed JSON from another program
type Json = Record<string, any>;

const BY_NAME: Record<string, Op> = {
  Bash: "shell",
  Read: "read",
  Edit: "edit",
  MultiEdit: "edit",
  Write: "edit",
  NotebookEdit: "edit",
  Grep: "search",
  Glob: "search",
  WebFetch: "web",
  WebSearch: "web",
  TodoWrite: "plan",
  Agent: "subagent",
};

/** A Claude Code tool name to its neutral operation; unknown tools are `other`. */
export function claudeOp(name: string): Op {
  if (/^mcp__[^_].*?__.+/.test(name)) return "mcp";
  return Object.hasOwn(BY_NAME, name) ? (BY_NAME[name] as Op) : "other";
}

/** A Claude Code tool that writes a whole file (creating it), so a live call reads "Writing". */
export const claudeCreates = (name: string): boolean => name === "Write";

/** An MCP tool's name in parts (`mcp__server__tool`); undefined for any other name. */
export function mcpParts(tool: string): { server: string; tool?: string } | undefined {
  if (!tool.startsWith("mcp__")) return undefined;
  const [server = "", ...rest] = tool.slice(5).split("__");
  return rest.length > 0 ? { server, tool: rest.join("__") } : { server };
}

const obj = (v: unknown): Json =>
  v && typeof v === "object" && !Array.isArray(v) ? (v as Json) : {};
const str = (v: unknown) => (typeof v === "string" ? v : undefined);
const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : undefined);
const defined = <T extends object>(o: T) =>
  Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)) as T;

const STEP_STATUS = new Set(["pending", "in_progress", "completed"]);

/** What a Claude Code tool call asks for, in the neutral shape of its operation. */
export function claudeArgs(name: string, input: unknown): ToolArgs {
  const i = obj(input);
  const op = claudeOp(name);
  switch (op) {
    case "shell":
      return defined({
        op,
        command: str(i.command) ?? "",
        description: str(i.description),
        background: i.run_in_background === true ? true : undefined,
      });
    case "read":
      return defined({
        op,
        path: str(i.file_path) ?? str(i.path) ?? "",
        offset: num(i.offset),
        limit: num(i.limit),
      });
    case "edit":
      return {
        op,
        files: [
          {
            path: str(i.file_path) ?? str(i.notebook_path) ?? str(i.path) ?? "",
            change: name === "Write" ? "create" : "update",
          },
        ],
      };
    case "search": {
      const mode: SearchMode =
        name === "Grep"
          ? i.output_mode === "content"
            ? "content"
            : i.output_mode === "count"
              ? "count"
              : "files"
          : "files";
      return defined({ op, pattern: str(i.pattern), path: str(i.path), mode });
    }
    case "web":
      return defined({ op, query: str(i.query), url: str(i.url), prompt: str(i.prompt) });
    case "subagent":
      return defined({
        op,
        description: str(i.description),
        prompt: str(i.prompt),
        subagentType: str(i.subagent_type),
        model: str(i.model),
      });
    case "mcp": {
      const parts = mcpParts(name);
      return { op, server: parts?.server ?? "", tool: parts?.tool ?? "", arguments: input };
    }
    case "plan": {
      const steps: PlanStep[] = (Array.isArray(i.todos) ? i.todos : []).map((t: Json) => ({
        text: String(t?.content ?? ""),
        status: STEP_STATUS.has(t?.status) ? t.status : "pending",
      }));
      return { op, steps };
    }
    default:
      return { op: "other" };
  }
}

/** Spec §9.1: detail stays small whatever the tool printed. */
const HUNKS_CAP_BYTES = 32 * 1024;
const STDERR_CAP_BYTES = 16 * 1024;
const enc = new TextEncoder();
const dec = new TextDecoder();

/** The last `cap` bytes of UTF-8 at most, never splitting a code point: a failing command's
 *  stderr ends with the error that matters. */
function tailBytes(s: string, cap: number): string {
  const bytes = enc.encode(s);
  if (bytes.length <= cap) return s;
  let start = bytes.length - cap;
  while (start < bytes.length && ((bytes[start] ?? 0) & 0xc0) === 0x80) start++; // skip continuation bytes
  return dec.decode(bytes.subarray(start));
}

/** Hunks in order until the array would pass 32 KiB serialized; the rest is dropped and marked. */
function boundedHunks(patch: unknown[]): { hunks: unknown[]; partial?: true } {
  const hunks: unknown[] = [];
  let size = 2; // "[]"
  for (const h of patch) {
    const add = enc.encode(JSON.stringify(h)).length + (hunks.length ? 1 : 0); // "," between
    if (size + add > HUNKS_CAP_BYTES) return { hunks, partial: true };
    size += add;
    hunks.push(h);
  }
  return { hunks };
}

/** A new file's content as the one hunk that adds every line of it. */
function createHunks(content: string): Hunk[] {
  if (content === "") return [];
  const lines = content.replace(/\r\n/g, "\n").split("\n");
  if (lines.at(-1) === "") lines.pop();
  const hunk: Hunk = {
    oldStart: 0,
    oldLines: 0,
    newStart: 1,
    newLines: lines.length,
    lines: lines.map((l) => `+${l}`),
  };
  return [hunk];
}

/** A create's one hunk, its lines cut to fit the cap (newLines stays the full count). */
function boundedCreate(content: string): { hunks: Hunk[]; partial?: true } {
  const [hunk] = createHunks(content);
  if (!hunk) return { hunks: [] };
  const fits = (h: Hunk) => enc.encode(JSON.stringify([h])).length <= HUNKS_CAP_BYTES;
  if (fits(hunk)) return { hunks: [hunk] };
  let lo = 0;
  let hi = hunk.lines.length;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (fits({ ...hunk, lines: hunk.lines.slice(0, mid) })) lo = mid;
    else hi = mid - 1;
  }
  return { hunks: [{ ...hunk, lines: hunk.lines.slice(0, lo) }], partial: true };
}

const jsonBytes = (v: unknown) => enc.encode(JSON.stringify(v)).length;

/** A Read's parsed lines cut to the cap (as hunks are): the first lines that fit, `partial` when some were dropped. */
function boundedLines<T>(lines: T[] | undefined): { lines?: T[]; partial?: true } {
  if (!lines) return {};
  if (jsonBytes(lines) <= HUNKS_CAP_BYTES) return { lines };
  let size = 2;
  let n = 0;
  for (const l of lines) {
    size += jsonBytes(l) + 1;
    if (size > HUNKS_CAP_BYTES) break;
    n++;
  }
  return { lines: lines.slice(0, n), partial: true };
}

/** A content search's groups cut to the cap: the first lines that fit (the count stays the true one). */
function boundedSearch(result: SearchResult): SearchResult {
  if (result.kind !== "content" || jsonBytes(result.groups) <= HUNKS_CAP_BYTES) return result;
  const groups: typeof result.groups = [];
  let size = 2;
  for (const g of result.groups) {
    const lines: typeof g.lines = [];
    size += jsonBytes({ file: g.file, lines: [] }) + 1;
    for (const l of g.lines) {
      size += jsonBytes(l) + 1;
      if (size > HUNKS_CAP_BYTES)
        return { ...result, groups: lines.length ? [...groups, { ...g, lines }] : groups };
      lines.push(l);
    }
    groups.push({ ...g, lines });
  }
  return { ...result, groups };
}

/** The stderr `detail.stderr` keeps: its capped tail, and only when it really ends the content
 *  (so it was split off `text`); otherwise it is part of the output and not shown twice. */
function bashStderr(content: string, toolUseResult: unknown): string | undefined {
  const stderr = obj(toolUseResult).stderr;
  if (typeof stderr !== "string" || !stderr) return undefined;
  const tail = tailBytes(stderr, STDERR_CAP_BYTES);
  return content.endsWith(tail) ? tail : undefined;
}

/** A Bash result's display text: its stdout. Claude Code appends stderr to the content, so the
 *  same stderr is cut off the end (it is `detail.stderr`). */
export function bashStdout(content: string, toolUseResult: unknown): string {
  const stderr = bashStderr(content, toolUseResult);
  return stderr ? content.slice(0, content.length - stderr.length) : content;
}

/**
 * Per-op detail from a result's `tool_use_result` (spec §9.1). Picks named fields only, so
 * `originalFile`, `file.base64` and `file.content` are never copied; anything that does not
 * fit the shared schema (an error string, a renamed field) yields no detail.
 */
export function claudeDetail(
  name: string,
  input: unknown,
  toolUseResult: unknown,
  content: string,
): ToolDetail | undefined {
  if (!toolUseResult || typeof toolUseResult !== "object" || Array.isArray(toolUseResult))
    return undefined;
  const j = toolUseResult as Json;
  const i = obj(input);
  let detail: unknown;
  const patched = Array.isArray(j.structuredPatch);
  const path = str(i.file_path) ?? str(i.notebook_path) ?? str(j.filePath) ?? "";
  switch (name) {
    case "Edit":
    case "MultiEdit":
      if (patched)
        detail = {
          op: "edit",
          files: [{ path, change: "update", ...boundedHunks(j.structuredPatch) }],
        };
      break;
    case "Write":
      if (j.type === "create")
        detail = {
          op: "edit",
          files: [{ path, change: "create", ...boundedCreate(str(i.content) ?? "") }],
        };
      else if (patched)
        detail = {
          op: "edit",
          files: [{ path, change: "update", ...boundedHunks(j.structuredPatch) }],
        };
      break;
    case "Bash":
      detail = defined({
        op: "shell",
        interrupted: j.interrupted === true,
        backgroundTaskId: str(j.backgroundTaskId),
        stderr: bashStderr(content, j),
      });
      break;
    case "Read": {
      const f = obj(j.file);
      if (j.type === "text")
        detail = defined({
          op: "read",
          ...boundedLines(parseNumbered(content)),
          startLine: num(f.startLine),
          numLines: num(f.numLines),
          totalLines: num(f.totalLines),
        });
      else if (j.type === "image")
        detail = {
          op: "read",
          image: defined({
            bytes: num(f.originalSize),
            width: num(f.dimensions?.originalWidth ?? f.dimensions?.displayWidth),
            height: num(f.dimensions?.originalHeight ?? f.dimensions?.displayHeight),
          }),
        };
      break;
    }
    case "Grep":
    case "Glob": {
      const args = claudeArgs(name, input);
      const result = args.op === "search" ? parseSearch(content, args.mode) : undefined;
      if (result) detail = { op: "search", result: boundedSearch(result) };
      break;
    }
    case "Agent": {
      const sub = defined({
        op: "subagent" as const,
        async: j.isAsync === true || j.status === "async_launched" ? true : undefined,
        toolUses: num(j.totalToolUseCount),
        tokens: num(j.totalTokens),
        durationMs: num(j.totalDurationMs),
      });
      if (Object.keys(sub).length > 1) detail = sub;
      break;
    }
    default:
      if (claudeOp(name) === "mcp" && j.structuredContent !== undefined)
        detail = { op: "mcp", structured: j.structuredContent };
  }
  if (detail === undefined) return undefined;
  const parsed = toolDetailSchema.safeParse(detail);
  return parsed.success ? parsed.data : undefined;
}

/** Classes a Claude Code background task by its `task_type` and the tool that started it. */
export function taskKind(taskType: string, toolName: string | undefined): TaskKind {
  switch (taskType) {
    case "local_agent":
    case "local_workflow":
    case "in_process_teammate":
    case "remote_agent":
      return "agent";
    case "monitor_mcp":
    case "monitor_ws":
      return "monitor";
    case "local_bash":
      return toolName === "Monitor" ? "monitor" : "shell";
    default:
      return "other";
  }
}

/** Maps Claude Code's final task status to the outcome we show; unknown statuses count as completed. */
export function taskOutcome(status: string): "completed" | "failed" | "stopped" {
  if (status === "failed") return "failed";
  if (status === "killed" || status === "stopped") return "stopped";
  return "completed";
}
