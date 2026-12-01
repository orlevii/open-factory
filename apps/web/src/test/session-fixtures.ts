import type {
  AgentDetail,
  AgentSummary,
  AnyEvent,
  Envelope,
  EventsPage,
  HarnessCapabilities,
  SessionEvent,
} from "@open-factory/shared";
import { HARNESSES } from "@open-factory/shared";
import { refFor } from "@/test/refs";

let seq = 0;
const at = "2026-11-18T10:00:00.000Z";
/** An envelope as the server sends it: one part per row, so a single row's part is its own body. */
export const envelope = (e: Omit<Envelope, "parts"> & { parts?: Envelope["parts"] }): Envelope => ({
  ...e,
  parts: e.parts ?? [{ id: e.id, body: e.body, createdAt: at }],
});
export const se = (event: AnyEvent, turnId: string | null = "t1"): SessionEvent => ({
  seq: ++seq,
  agentRef: refFor("dev"),
  turnId,
  at,
  event,
});
type CallEv = Extract<AnyEvent, { type: "tool_call" }>;
const strOf = (v: unknown): string | undefined => (typeof v === "string" ? v : undefined);
/** A `tool_call` event from a Claude-shaped name and input, its `args` derived the way the Claude
 *  adapter does (a test builder only: the web reads `args`, never the name). `args` overrides. */
export const toolCallEv = (c: Omit<CallEv, "args"> & { args?: CallEv["args"] }): CallEv => {
  const { args: given, ...rest } = c;
  const i = (c.input ?? {}) as Record<string, unknown>;
  let args: CallEv["args"] = { op: "other" };
  const n = c.name;
  if (n === "Bash")
    args = {
      op: "shell",
      command: strOf(i.command) ?? "",
      ...(strOf(i.description) !== undefined ? { description: strOf(i.description) } : {}),
    };
  else if (n === "Read") args = { op: "read", path: strOf(i.file_path) ?? "" };
  else if (n === "Edit" || n === "MultiEdit" || n === "Write" || n === "NotebookEdit")
    args = {
      op: "edit",
      files: [
        {
          path: strOf(i.file_path) ?? strOf(i.notebook_path) ?? "",
          change: n === "Write" ? "create" : "update",
        },
      ],
    };
  else if (n === "Grep" || n === "Glob")
    args = {
      op: "search",
      mode:
        n === "Grep" && (i.output_mode === "content" || i.output_mode === "count")
          ? i.output_mode
          : "files",
      ...(strOf(i.pattern) !== undefined ? { pattern: strOf(i.pattern) } : {}),
      ...(strOf(i.path) !== undefined ? { path: strOf(i.path) } : {}),
    };
  else if (n === "WebFetch" || n === "WebSearch")
    args = {
      op: "web",
      ...(strOf(i.url) ? { url: strOf(i.url) } : {}),
      ...(strOf(i.query) ? { query: strOf(i.query) } : {}),
      ...(strOf(i.prompt) ? { prompt: strOf(i.prompt) } : {}),
    };
  else if (n === "Agent")
    args = {
      op: "subagent",
      ...(strOf(i.description) !== undefined ? { description: strOf(i.description) } : {}),
      ...(strOf(i.prompt) !== undefined ? { prompt: strOf(i.prompt) } : {}),
      ...(strOf(i.subagent_type) !== undefined ? { subagentType: strOf(i.subagent_type) } : {}),
    };
  else if (n.startsWith("mcp__")) {
    const [server = "", ...tool] = n.slice(5).split("__");
    args = { op: "mcp", server, tool: tool.join("__"), arguments: c.input };
  }
  return { ...rest, args: given ?? args };
};
export const resetSeq = () => {
  seq = 0;
};

/** Claude Code's real capabilities (the shared table), so a change there reaches every golden that shows a control. */
export const allCapabilities: HarnessCapabilities = HARNESSES.claude.capabilities;

/** A complete AgentSummary: a root, local, active agent. */
export const agentSummary = (over: Partial<AgentSummary> = {}): AgentSummary => ({
  ref: refFor(over.handle ?? "dev"),
  handle: "dev",
  displayName: "Dev agent",
  description: "",
  status: "idle",
  turnOpen: false,
  runtime: "local",
  harness: "claude",
  harnessCapabilities: allCapabilities,
  kind: "persistent",
  manageOrg: false,
  reportsTo: { kind: "human", ref: refFor("or"), handle: "or" },
  reports: 0,
  openTasks: 0,
  credential: "work",
  projects: [],
  depth: 0,
  archivedAt: null,
  restartPending: false,
  restartWaitingOn: 0,
  restartChanges: [],
  background: { tasks: [], crons: 0 },
  crons: [],
  cronZone: "UTC",
  stopCronsPending: false,
  scheduleCount: 0,
  model: null,
  effort: null,
  avatarVersion: null,
  color: null,
  ...over,
});

export const detail = (
  over: Partial<AgentSummary> = {},
  queue: AgentDetail["queue"] = [],
  lastSeq = 10,
): AgentDetail => ({
  agent: agentSummary(over),
  queue,
  lastSeq,
});

export function conversation(): EventsPage {
  resetSeq();
  return {
    hasMore: { before: false, after: false },
    events: [
      se({ type: "process_started", resumed: false }, null),
      se(
        {
          type: "message_in",
          messages: [
            envelope({
              id: "m1",
              from: "@or",
              fromKind: "human",
              kind: "message",
              urgent: true,
              body: "Please **list** files",
            }),
          ],
        },
        null,
      ),
      se(
        {
          type: "session_started",
          sessionId: "s",
          model: "claude-haiku-5-5",
          cwd: "/w",
          harness: "claude",
          harnessVersion: "2.1.327",
        },
        null,
      ),
      se({ type: "turn_started" }),
      se({
        type: "tool_call",
        callId: "tu1",
        name: "Bash",
        input: { command: "ls -la" },
        args: { op: "shell", command: "ls -la" },
      }),
      se({ type: "tool_result", callId: "tu1", text: "README.md\nsrc", isError: false }),
      se({ type: "assistant_text", text: "Two entries." }),
      se({
        type: "usage",
        model: "m",
        inputTokens: 1,
        outputTokens: 1,
        cachedInputTokens: 0,
        cacheWriteTokens: 0,
        costUsd: 0,
        durationMs: 1,
        numTurns: 1,
      }),
      se({ type: "turn_end", isError: false, terminalReason: "completed", numTurns: 1 }),
      se(
        {
          type: "compacted",
          trigger: "manual",
          preTokens: 27545,
          postTokens: 15259,
          summary: "This session is being continued…",
        },
        "t2",
      ),
    ],
  };
}
