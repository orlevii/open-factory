import {
  type AnyEvent,
  type BackgroundTask,
  monitorEnd,
  redactWsUrl,
  type SubagentProgress,
  type TaskEnded,
  type TaskKind,
  taskKind,
  taskOutcome,
} from "@open-factory/shared";

type StartedEvent = Extract<AnyEvent, { type: "background_task_started" }>;
type TaskSetEntry = {
  taskId: string;
  taskType: string;
  description?: string;
  ambient?: boolean;
  awaited?: boolean;
};

/** How many unclaimed tool calls are remembered; the oldest is dropped past this. */
const MAX_TOOL_CALLS = 200;
/** How many tasks dropped by `set` are remembered so their finish event can still end them. */
const MAX_DROPPED = 50;
const TRACKED_TOOLS = new Set(["Bash", "Monitor", "Agent", "Task"]);

/** What a tool call said about the background task it may start. */
type ToolCall = {
  name: string;
  seq: number;
  command?: string;
  commandRedacted?: true;
  monitor?: { persistent?: unknown; timeout_ms?: unknown };
  subagentType?: string;
};

type TrackedTask = {
  kind: TaskKind;
  description: string;
  startedAt: number;
  ambient: boolean;
  awaited: boolean;
  toolUseId?: string;
  eventSeq?: number;
  command?: string;
  commandRedacted?: true;
  persistent?: true;
  endsBy?: string;
  subagentType?: string;
};

function field(input: unknown, key: string): unknown {
  return typeof input === "object" && input !== null
    ? (input as Record<string, unknown>)[key]
    : undefined;
}

/**
 * The server's live view of background work: each Claude Code task joined to the tool call that started it,
 * plus the ended tasks waiting to be published. Plain maps; the runtime feeds it events and asks it questions.
 */
export class BackgroundTasks {
  private readonly tasks = new Map<string, TrackedTask>();
  private readonly toolCalls = new Map<string, ToolCall>();
  private ended: TaskEnded[] = [];
  /** Tasks `set` dropped, taskId -> toolUseId (if any); oldest first, capped at MAX_DROPPED. */
  private readonly dropped = new Map<string, string | undefined>();

  /** Count of all live tasks, ambient and awaited ones included. */
  get size(): number {
    return this.tasks.size;
  }

  /** Remembers a Bash, Monitor, Agent or Task call until its background task starts (or the turn ends). */
  toolCall(e: { toolUseId: string; name: string; input: unknown }, seq: number): void {
    if (!TRACKED_TOOLS.has(e.name)) return;
    const call: ToolCall = { name: e.name, seq };
    if (e.name === "Bash" || e.name === "Monitor") {
      const command = field(e.input, "command");
      if (typeof command === "string") call.command = command;
      else if (e.name === "Monitor") {
        const url = field(field(e.input, "ws"), "url");
        if (typeof url === "string") {
          const redacted = redactWsUrl(url);
          if (redacted.url !== "") call.command = redacted.url;
          if (redacted.redacted) call.commandRedacted = true;
        }
      }
    }
    if (e.name === "Monitor") {
      call.monitor = {
        persistent: field(e.input, "persistent"),
        timeout_ms: field(e.input, "timeout_ms"),
      };
    }
    if (e.name === "Agent" || e.name === "Task") {
      const subagentType = field(e.input, "subagent_type");
      if (typeof subagentType === "string") call.subagentType = subagentType;
    }
    this.toolCalls.delete(e.toolUseId); // re-inserting moves it to the newest end
    this.toolCalls.set(e.toolUseId, call);
    while (this.toolCalls.size > MAX_TOOL_CALLS) {
      const oldest = this.toolCalls.keys().next().value;
      if (oldest === undefined) break;
      this.toolCalls.delete(oldest);
    }
  }

  /** The turn ended: tool calls that never started a task will not get one. */
  endTurn(): void {
    this.toolCalls.clear();
  }

  /** A background task started: claims its tool call and records what the call said about it. */
  started(e: StartedEvent, now: number): void {
    const call = e.toolUseId !== undefined ? this.toolCalls.get(e.toolUseId) : undefined;
    if (e.toolUseId !== undefined) this.toolCalls.delete(e.toolUseId);
    const existing = this.tasks.get(e.taskId);
    const kind = taskKind(e.taskType, call?.name);
    const startedAt = existing ? Math.min(existing.startedAt, now) : now;
    const task: TrackedTask = {
      kind,
      description: e.description ?? existing?.description ?? "",
      startedAt,
      ambient: existing?.ambient ?? false,
      awaited: existing?.awaited ?? false,
    };
    if (e.toolUseId !== undefined) task.toolUseId = e.toolUseId;
    if (call) {
      task.eventSeq = call.seq;
      if (call.command !== undefined) task.command = call.command;
      if (call.commandRedacted) task.commandRedacted = true;
      if (call.monitor) {
        const end = monitorEnd(call.monitor, startedAt);
        if ("persistent" in end) task.persistent = true;
        else task.endsBy = end.endsBy;
      }
      const subagentType = e.subagentType ?? call.subagentType;
      if (subagentType !== undefined) task.subagentType = subagentType;
    } else if (e.subagentType !== undefined) {
      task.subagentType = e.subagentType;
    }
    this.tasks.set(e.taskId, task);
  }

  /**
   * Replaces the live set. Known tasks keep their details and start time; new ones start now.
   * Tasks left out are dropped WITHOUT a TaskEnded (the runtime calls `finished` when their end event arrives);
   * they are remembered briefly so that later `finished` still ends them.
   */
  set(tasks: readonly TaskSetEntry[], now: number): void {
    const next = new Map<string, TrackedTask>();
    for (const t of tasks) {
      const known = this.tasks.get(t.taskId);
      if (known) {
        known.ambient = Boolean(t.ambient);
        known.awaited = Boolean(t.awaited);
        if (known.description === "" && t.description) known.description = t.description;
        next.set(t.taskId, known);
        continue;
      }
      next.set(t.taskId, {
        kind: taskKind(t.taskType, undefined),
        description: t.description ?? "",
        startedAt: now,
        ambient: Boolean(t.ambient),
        awaited: Boolean(t.awaited),
      });
    }
    for (const [id, task] of this.tasks) {
      if (next.has(id)) continue;
      this.dropped.delete(id);
      this.dropped.set(id, task.toolUseId);
    }
    while (this.dropped.size > MAX_DROPPED) {
      const oldest = this.dropped.keys().next().value;
      if (oldest === undefined) break;
      this.dropped.delete(oldest);
    }
    this.tasks.clear();
    for (const [id, task] of next) this.tasks.set(id, task);
  }

  /** A background task finished: queues its outcome and returns the tool call that launched it, if known. */
  finished(e: { taskId: string; status: string }, now: number): string | undefined {
    const task = this.tasks.get(e.taskId);
    let toolUseId: string | undefined;
    if (task) {
      this.tasks.delete(e.taskId);
      toolUseId = task.toolUseId;
    } else if (this.dropped.has(e.taskId)) {
      toolUseId = this.dropped.get(e.taskId);
      this.dropped.delete(e.taskId);
    } else return undefined; // already finished, or never seen
    this.ended.push({
      taskId: e.taskId,
      outcome: taskOutcome(e.status),
      at: new Date(now).toISOString(),
    });
    return toolUseId;
  }

  takeEnded(): TaskEnded[] {
    const out = this.ended;
    this.ended = [];
    return out;
  }

  /** The live tasks to show: not ambient, and not awaited while the turn is open. Oldest first. */
  view(
    progressOf: (toolUseId: string) => SubagentProgress | undefined,
    turnOpen: boolean,
  ): BackgroundTask[] {
    return this.visible(turnOpen).map(([taskId, t]) => {
      const out: BackgroundTask = {
        taskId,
        kind: t.kind,
        description: t.description,
        startedAt: new Date(t.startedAt).toISOString(),
      };
      if (t.toolUseId !== undefined) out.toolUseId = t.toolUseId;
      if (t.eventSeq !== undefined) out.eventSeq = t.eventSeq;
      if (t.command !== undefined) out.command = t.command;
      if (t.commandRedacted) out.commandRedacted = true;
      if (t.persistent) out.persistent = true;
      if (t.endsBy !== undefined) out.endsBy = t.endsBy;
      if (t.subagentType !== undefined) out.subagentType = t.subagentType;
      if (t.kind === "agent" && t.toolUseId !== undefined) {
        const p = progressOf(t.toolUseId);
        if (p) {
          out.progress = { toolUses: p.toolUses, tokens: p.tokens };
          if (p.lastTool !== undefined) out.progress.lastTool = p.lastTool;
        }
      }
      return out;
    });
  }

  /** Status input: a subagent is running and counts toward `working`/`waiting`. */
  agentTasks(turnOpen: boolean): boolean {
    return this.visible(turnOpen).some(([, t]) => t.kind === "agent");
  }

  /** Status input: a non-subagent task is running. */
  otherTasks(turnOpen: boolean): boolean {
    return this.visible(turnOpen).some(([, t]) => t.kind !== "agent");
  }

  /** True when this tool use launched a subagent: a pending Agent/Task call or a live agent task. */
  isAgentToolUse(toolUseId: string): boolean {
    const call = this.toolCalls.get(toolUseId);
    if (call && (call.name === "Agent" || call.name === "Task")) return true;
    for (const t of this.tasks.values())
      if (t.kind === "agent" && t.toolUseId === toolUseId) return true;
    return false;
  }

  /** A live ambient task exists. */
  ambientLive(): boolean {
    for (const t of this.tasks.values()) if (t.ambient) return true;
    return false;
  }

  /** Live non-ambient tasks, awaited ones included (as `busy()` counts them). */
  nonAmbient(): number {
    let n = 0;
    for (const t of this.tasks.values()) if (!t.ambient) n += 1;
    return n;
  }

  clear(): void {
    this.tasks.clear();
    this.dropped.clear();
    this.toolCalls.clear();
    this.ended = [];
  }

  /** Non-ambient tasks that are not held back by an open turn, oldest first (stable for equal times). */
  private visible(turnOpen: boolean): [string, TrackedTask][] {
    return [...this.tasks]
      .filter(([, t]) => !t.ambient && !(t.awaited && turnOpen))
      .sort(([, a], [, b]) => a.startedAt - b.startedAt);
  }
}
