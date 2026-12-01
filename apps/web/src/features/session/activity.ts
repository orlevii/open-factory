import type { Op, ToolArgs } from "@open-factory/shared";
import type { OpenTurnRows, SubagentRow, ToolRow } from "./rows";

/** What the agent is doing now (U3 §5.1): data only; `ActivityLine` formats it. */
export type ActivityKind =
  | "tool_input"
  | "tool"
  | "subagent"
  | "subagents"
  | "thinking"
  | "text"
  | "working"
  | "compacting";
export type Activity = {
  kind: ActivityKind;
  /** What the tool did; the verb and the path styling follow it. */
  op?: Op;
  /** The harness's own name for the tool: the label's fallback when there is no target. */
  tool?: string;
  target?: string;
  more?: number;
  /** The target is the agent's own words (a shell `description`): it reads as prose, with no verb. */
  prose?: true;
  /** A landed edit that creates its first file: the verb is "Writing", as the Write tool's was. Live
   *  input carries no change kind, so a live edit always reads "Editing". */
  create?: true;
};

/** The live state's parts the activity reads (PR4's `LiveState` satisfies it; PR1 passes nothing). */
export type ActivityLive = {
  /** `target` is the raw file path, command or pattern the adapter parsed early (U3 §11.1). */
  toolInput?: { callId?: string; op: Op; name: string; target?: string; bytes?: number };
  thinking?: { tokens: number };
  texts: readonly unknown[];
};

export const WORKING: Activity = { kind: "working" };
/** A compaction is running: it isn't a tool call or a reply, and it can't be interrupted (D5). */
export const COMPACTING: Activity = { kind: "compacting" };

const firstLine = (s: string) => s.split("\n", 1)[0]?.trim() || undefined;
const baseName = (path: string) => path.slice(path.lastIndexOf("/") + 1) || undefined;

/** An MCP tool's name in parts (`mcp__server__tool`), shared by the activity line and the tool row so
 *  both read "server · tool" and truncate the server first (`McpName`). Undefined for other tools. */
export function mcpParts(tool: string): { server: string; tool?: string } | undefined {
  if (!tool.startsWith("mcp__")) return undefined;
  const [server = "", ...rest] = tool.slice(5).split("__");
  return rest.length > 0 ? { server, tool: rest.join("__") } : { server };
}

/** The short target of a tool call, shared by the open tool and the subagent's live line: a shell
 *  call's `description` else the command's first line, a file's name, a search's pattern, a web
 *  query or URL, and an MCP tool's "server · tool". Undefined when the call has none of these. */
export function formatTarget(args: ToolArgs): string | undefined {
  switch (args.op) {
    case "shell":
      return (args.description && firstLine(args.description)) ?? firstLine(args.command);
    case "read":
      return baseName(args.path);
    case "edit": {
      const p = args.files[0]?.path;
      return p ? baseName(p) : undefined;
    }
    case "search":
      return firstLine(args.pattern ?? "");
    case "web":
      return firstLine(args.query ?? args.url ?? "");
    case "mcp":
      return `${args.server} · ${args.tool}`;
    default:
      return undefined;
  }
}

/** A live tool input's raw target (a path, a command, a pattern, as the adapter scanned it) in the
 *  same short form a landed call gets, so the label doesn't change when the call lands. */
export function formatLiveTarget(op: Op, raw: string): string | undefined {
  return op === "read" || op === "edit"
    ? baseName(raw)
    : op === "shell" || op === "search"
      ? firstLine(raw)
      : raw || undefined;
}

/** A landed edit whose first file is new (`change: "create"`): the Write tool's call, as the edit op. */
export const isCreate = (args: ToolArgs) =>
  args.op === "edit" && args.files[0]?.change === "create";

/** A shell call the agent described: its description already says what it does ("Run the tests"). */
const described = (r: ToolRow) => r.call.args.op === "shell" && !!r.call.args.description?.trim();

const subagentName = (r: SubagentRow) => {
  const d = r.call.args.op === "subagent" ? r.call.args.description : undefined;
  return d?.trim() ? firstLine(d) : r.call.name;
};

/** The first that applies: live tool input, open subagents, the newest open tool, thinking, live
 *  text, else "Working" (U3 §5.1). */
export function deriveActivity(
  open: OpenTurnRows | undefined,
  live: ActivityLive | undefined,
): Activity {
  if (live?.toolInput) {
    const { op, name, target: raw } = live.toolInput;
    // The raw target through the same short form: the label stays put when the call lands for file
    // and search tools. A shell call is the accepted exception (review m3): live input carries only
    // the command, and the landed call's `description`, when it has one, takes over ("Running
    // `pnpm test`" becomes "Running the tests").
    const target = raw === undefined ? undefined : formatLiveTarget(op, raw);
    return target === undefined
      ? { kind: "tool_input", op, tool: name }
      : { kind: "tool_input", op, tool: name, target };
  }
  const subs = open?.openSubagents ?? [];
  const newest = subs.at(-1);
  if (newest) {
    const target = subagentName(newest);
    return subs.length === 1
      ? { kind: "subagent", target }
      : { kind: "subagents", target, more: subs.length - 1 };
  }
  const tool = open?.newestOpenTool;
  if (tool) {
    const { name } = tool.call;
    const op = tool.call.args.op;
    const target = formatTarget(tool.call.args);
    const create = isCreate(tool.call.args) ? { create: true as const } : {};
    if (target === undefined) return { kind: "tool", op, tool: name, ...create };
    return described(tool)
      ? { kind: "tool", op, tool: name, target, prose: true, ...create }
      : { kind: "tool", op, tool: name, target, ...create };
  }
  if (live?.thinking) return { kind: "thinking" };
  if (live && live.texts.length > 0) return { kind: "text" };
  return WORKING;
}

/** A primitive per distinct activity, for memo and hold keys. */
export const activityKey = (a: Activity) =>
  `${a.kind}:${a.op ?? ""}:${a.tool ?? ""}:${a.target ?? ""}:${a.more ?? ""}:${a.prose ? "p" : ""}:${a.create ? "c" : ""}`;
