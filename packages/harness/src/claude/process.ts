import { randomUUID } from "node:crypto";
import { boundVersion, type Command, type HarnessEvent, parseCommands } from "@brownie/shared";
import { AsyncQueue } from "../async-queue.ts";
import { renderEnvelopes } from "../envelope.ts";
import type { LiveEvent } from "../live.ts";
import {
  BROWNIE_MCP_SERVER,
  type DriverLog,
  exitWithin,
  MCP_NOT_READY_MSG,
  MCP_READY_TIMEOUT_MS,
  StderrTail,
  silent,
} from "../process-support.ts";
import type { Transport } from "../transport/types.ts";
import {
  type AgentRuntimeSpec,
  type BrownieMessage,
  type ExitInfo,
  type HarnessProcess,
  ProcessNotRunningError,
} from "../types.ts";
import {
  createMapperState,
  flushMapper,
  type MapperState,
  mapLine,
  markInputPending,
} from "./mapper.ts";

/** U3 §13.3: how long `initialize` may take before the process goes on without a command list. */
export const COMMANDS_TIMEOUT_MS = 5000;

/** #425: how often the first input asks `mcp_status` again while the Brownie MCP server is pending. */
const MCP_POLL_MS = 250;

type Json = Record<string, unknown>;
const isObject = (v: unknown): v is Json => typeof v === "object" && v !== null;

/** Keeps the well-formed entries of `initialize`'s `commands` (bounded, a warning per dropped one); else no list. */
function commandsOf(response: Json | undefined, log: DriverLog): Command[] | undefined {
  if (!Array.isArray(response?.commands)) return undefined;
  return parseCommands(response.commands, (entry) =>
    log.warn({ entry: JSON.stringify(entry)?.slice(0, 300) }, "dropped a malformed command entry"),
  );
}

export class ClaudeProcess implements HarnessProcess {
  readonly events: AsyncQueue<HarnessEvent> = new AsyncQueue();
  /** Partial-message events (U3 §11.1), never persisted; ends with `events`. */
  readonly live: AsyncQueue<LiveEvent> = new AsyncQueue();
  /** Each delivered event's stdout line, beside it so the event's shape stays as persisted. */
  private readonly lines = new WeakMap<object, number>();
  /** Non-empty stdout lines seen so far. */
  private line = 0;
  private readonly mapper: MapperState;
  private readonly stderr = new StderrTail();
  private stopRequested = false;
  private stopping: Promise<ExitInfo> | undefined;
  private exited: ExitInfo | undefined;
  private readonly exitPromise: Promise<ExitInfo>;
  /** Our control requests awaiting their `control_response`, by request id. */
  private readonly pending = new Map<string, (response: Json | undefined) => void>();
  private commandList: Promise<Command[] | undefined>;
  /** #425: the first input's wait for the Brownie MCP server; every input line goes after it. */
  private mcpReady: Promise<void> | undefined;
  private onStartFailed!: () => void;
  /** Resolves at a start or resume error: the first input stops waiting for the MCP server. */
  private readonly startFailed = new Promise<void>((resolve) => {
    this.onStartFailed = resolve;
  });
  harnessVersion: string | undefined;
  private readonly ref: string;

  constructor(
    spec: AgentRuntimeSpec,
    opts: { resumeSessionId?: string; fork?: true },
    private readonly transport: Transport,
    private readonly log: DriverLog = silent,
  ) {
    const ctx = { agent: spec.ref };
    this.ref = spec.ref;
    this.mapper = createMapperState({
      // A fork's failure is a start failure: there is no session of the agent's own to call unrecoverable.
      resumed: Boolean(opts.resumeSessionId) && !opts.fork,
      onUnmapped: (kind) => log.warn({ ...ctx, kind }, "unmapped stream-json line"),
    });
    const pumpStdout = async () => {
      for await (const line of transport.stdout) {
        if (!line.trim()) continue;
        const lineNo = ++this.line;
        let parsed: unknown;
        try {
          parsed = JSON.parse(line);
        } catch {
          log.debug({ ...ctx, line }, "claude stdout");
          log.warn({ ...ctx, line: line.slice(0, 500) }, "non-JSON stdout line");
          continue;
        }
        // Partial messages are ~200 lines a turn: kept out of the debug log (U3 §11.1).
        if ((parsed as { type?: unknown } | null)?.type !== "stream_event")
          log.debug({ ...ctx, line }, "claude stdout");
        try {
          if (this.onControl(parsed)) continue;
          const { events, live } = mapLine(parsed, this.mapper, lineNo);
          for (const e of events) this.push(e, lineNo);
          for (const l of live) this.live.push(l);
        } catch (err) {
          // A mapper bug must not stop the pump: `exited` has to be sent.
          log.warn({ ...ctx, err, line: line.slice(0, 500) }, "could not map stdout line");
        }
      }
    };
    const pumpStderr = async () => {
      for await (const line of transport.stderr) {
        log.warn({ ...ctx, line }, "claude stderr");
        this.stderr.push(line);
      }
    };
    // Every line is mapped before `exited`: the transport ends the iterables once the process is gone.
    this.exitPromise = Promise.all([pumpStdout(), pumpStderr(), transport.exit]).then(([, , x]) => {
      // Whatever the exit adds comes after every stdout line.
      const exitLine = ++this.line;
      if (x.spawnError) {
        const message =
          x.spawnError.code === "ENOENT" || x.spawnError.code === "EACCES"
            ? "Claude Code not found: set BROWNIE_CLAUDE_BIN or put claude on PATH"
            : `Could not start Claude Code: ${x.spawnError.message}`;
        this.push({ type: "error", source: "spawn", message }, exitLine);
      }
      const info: ExitInfo = { code: x.code, signal: x.signal };
      this.exited = info;
      for (const resolve of this.pending.values()) resolve(undefined);
      try {
        for (const e of flushMapper(this.mapper)) this.push(e, exitLine);
      } catch (err) {
        log.warn({ ...ctx, err }, "could not flush mapper");
      }
      this.push(
        {
          type: "exited",
          code: info.code,
          signal: info.signal,
          stderrTail: this.stderr.toString(),
          expected: this.stopRequested,
        },
        exitLine,
      );
      this.events.end();
      this.live.end();
      return info;
    });
    // Sent first, as the Agent SDK does (spike §2). Re-sending it later in a process is unverified.
    this.commandList = this.request({ subtype: "initialize" }, COMMANDS_TIMEOUT_MS).then((r) => {
      this.harnessVersion = boundVersion(r?.claude_code_version);
      return commandsOf(r, this.log);
    });
  }

  /** Writes a control request; resolves with its success payload, or undefined on an error, a timeout or an exit. */
  private request(request: Json, timeoutMs: number): Promise<Json | undefined> {
    const id = randomUUID();
    return new Promise((resolve) => {
      const timer = setTimeout(() => done(undefined), timeoutMs);
      const done = (r: Json | undefined) => {
        clearTimeout(timer);
        this.pending.delete(id);
        resolve(r);
      };
      this.pending.set(id, done);
      this.write({ type: "control_request", request_id: id, request }).catch(() => done(undefined));
    });
  }

  /** Control lines are the driver's, never the event log's. True when the line was one. */
  private onControl(line: unknown): boolean {
    if (!isObject(line)) return false;
    if (line.type === "control_response") {
      const r = isObject(line.response) ? line.response : {};
      const resolve = this.pending.get(String(r.request_id));
      resolve?.(r.subtype === "success" && isObject(r.response) ? r.response : undefined);
      return true;
    }
    if (line.type === "control_request") {
      // Nothing Claude asks the host for is supported (permissions, hooks and MCP stay in Claude).
      this.write({
        type: "control_response",
        response: {
          subtype: "error",
          request_id: line.request_id,
          error: "Not supported by this host",
        },
      }).catch(() => {});
      return true;
    }
    return false;
  }

  /**
   * #425: the CLI's first API call doesn't wait for MCP servers, so a first turn can run without Brownie's tools.
   * Resolves once `mcp_status` shows the Brownie server out of `pending` (connected, failed or not configured), when the
   * CLI can't tell (an error answer, an exit), or after MCP_READY_TIMEOUT_MS, logged. Asked once, at the first input.
   */
  private brownieMcpReady(): Promise<void> {
    this.mcpReady ??= this.waitForBrownieMcp();
    return this.mcpReady;
  }

  private async waitForBrownieMcp(): Promise<void> {
    const started = Date.now();
    const deadline = started + MCP_READY_TIMEOUT_MS;
    const failed = Symbol("start failed");
    let last = "no answer";
    for (;;) {
      const left = deadline - Date.now();
      if (left <= 0) break;
      const r = await Promise.race([
        this.request({ subtype: "mcp_status" }, left),
        this.startFailed.then((): typeof failed => failed),
      ]);
      // A process that failed to start (a missing resume session) isn't kept waiting: its error is the runtime's.
      if (r === failed || this.exited) return;
      if (r) {
        const servers = Array.isArray(r.mcpServers) ? r.mcpServers : [];
        const brownie = servers.find((s) => isObject(s) && s.name === BROWNIE_MCP_SERVER);
        if (!isObject(brownie) || brownie.status !== "pending") return;
        last = "pending";
      } else if (Date.now() < deadline) return; // an error answer: this CLI can't tell
      const wait = Math.min(MCP_POLL_MS, deadline - Date.now());
      if (wait > 0)
        await Promise.race([new Promise((resolve) => setTimeout(resolve, wait)), this.startFailed]);
    }
    this.log.warn(
      { agent: this.ref, waitedMs: Date.now() - started, status: last },
      MCP_NOT_READY_MSG,
    );
  }

  commands(): Promise<Command[] | undefined> {
    return this.commandList;
  }

  async raw(text: string): Promise<void> {
    await this.brownieMcpReady();
    return this.write({ type: "user", message: { role: "user", content: text } });
  }

  private push(e: HarnessEvent, line: number) {
    if (e.type === "error" && (e.source === "resume" || e.source === "spawn")) this.onStartFailed();
    this.lines.set(e, line);
    this.events.push(e);
  }

  /** The stdout line an event delivered by this process came from (U3 §11.2). */
  lineOf(event: object): number | undefined {
    return this.lines.get(event);
  }

  get pid() {
    return this.transport.pid;
  }

  private write(obj: unknown): Promise<void> {
    if (this.exited) return Promise.reject(new ProcessNotRunningError());
    // Every line is JSON.stringify output: a malformed stdin line kills Claude (S0).
    return this.transport.write(JSON.stringify(obj));
  }

  async send(messages: BrownieMessage[]): Promise<void> {
    markInputPending(this.mapper);
    await this.brownieMcpReady();
    return this.write({
      type: "user",
      message: { role: "user", content: renderEnvelopes(messages) },
    });
  }

  async control(cmd: "compact" | "clear" | "interrupt" | "stop_task", arg?: string): Promise<void> {
    if (cmd === "stop_task") {
      if (!arg) throw new Error("stop_task needs a task id");
      return this.write({
        type: "control_request",
        request_id: randomUUID(),
        request: { subtype: "stop_task", task_id: arg },
      });
    }
    if (cmd === "interrupt")
      return this.write({
        type: "control_request",
        request_id: randomUUID(),
        request: { subtype: "interrupt" },
      });
    if (cmd === "compact") this.mapper.manualCompactPending = true;
    // A user line like any input: it goes after the first input's wait, in order.
    await this.brownieMcpReady();
    const text = cmd === "compact" ? (arg ? `/compact ${arg}` : "/compact") : "/clear";
    return this.write({ type: "user", message: { role: "user", content: text } });
  }

  /** Close stdin, wait graceMs, SIGTERM, wait termWaitMs. Never SIGKILL (it orphans background shells);
   *  `forceKill()` is the explicit last resort. Idempotent: every call returns the same promise. */
  stop(opts: { graceMs?: number; termWaitMs?: number } = {}): Promise<ExitInfo> {
    this.stopping ??= this.doStop(opts);
    return this.stopping;
  }

  private async doStop({
    graceMs = 3000,
    termWaitMs = 10_000,
  }: {
    graceMs?: number;
    termWaitMs?: number;
  }): Promise<ExitInfo> {
    if (this.exited) return this.exited;
    this.stopRequested = true;
    this.transport.endInput();
    const winner = await exitWithin(this.exitPromise, graceMs);
    if (winner) return winner;
    await this.transport.terminate();
    const after = await exitWithin(this.exitPromise, termWaitMs);
    if (after) return after;
    this.log.error({ pid: this.transport.pid }, "claude did not exit after SIGTERM");
    return { code: null, signal: null, timedOut: true };
  }

  forceKill(): Promise<void> {
    return this.transport.forceKill();
  }
}
