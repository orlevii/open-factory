import { randomUUID } from "node:crypto";
import { PassThrough } from "node:stream";
import type { AgentRuntimeSpec } from "@brownie/harness";
import { FakeTransport } from "@brownie/harness/testing";
import type { HarnessId } from "@brownie/shared";
import type { DockerClient } from "../../runtime/docker/client.ts";
import type {
  ConnectionState,
  IsolationCapabilities,
  ProbeResult,
  Runner,
  RunnerCheck,
  RunnerConnection,
  RunnerIsolation,
  RunResult,
  ServerEndpoint,
  StopResult,
  Workload,
  WorkloadInfo,
  WorkloadRef,
  WorkloadSpec,
} from "../types.ts";

/** This machine's capabilities per isolation, as the real ones declare them. */
const CAPABILITIES: Record<"host" | "docker", IsolationCapabilities> = {
  host: {
    sandboxed: false,
    image: false,
    dockerInside: false,
    browser: true,
    clock: "host",
    home: "user",
  },
  docker: {
    sandboxed: true,
    image: true,
    dockerInside: true,
    browser: true,
    clock: "utc",
    home: "owned",
  },
};

/** A Connection that reaches nothing: `run` answers from a script, `spawn` hands out fake transports. */
export class FakeConnection implements RunnerConnection {
  readonly kind = "this_machine" as const;
  readonly runs: string[][] = [];
  readonly spawned: { cmd: string[]; transport: FakeTransport }[] = [];
  private current: ConnectionState = { state: "ready" };
  private readonly listeners = new Set<(s: ConnectionState) => void>();

  constructor(
    private readonly o: {
      onRun?: (cmd: string[]) => RunResult;
      docker?: DockerClient;
      endpoint?: ServerEndpoint;
    } = {},
  ) {}

  get state() {
    return this.current;
  }
  /** Changes the state and tells the listeners, as a dropped or restored connection would. */
  setState(s: ConnectionState) {
    this.current = s;
    for (const fn of this.listeners) fn(s);
  }
  onState(fn: (s: ConnectionState) => void) {
    this.listeners.add(fn);
    return () => {
      this.listeners.delete(fn);
    };
  }
  spawn(cmd: string[]) {
    const transport = new FakeTransport();
    this.spawned.push({ cmd, transport });
    return transport;
  }
  async run(cmd: string[]) {
    this.runs.push(cmd);
    return this.o.onRun?.(cmd) ?? { code: 0, stdout: "", stderr: "" };
  }
  docker() {
    return this.o.docker;
  }
  async connectTcp() {
    return new PassThrough();
  }
  serverEndpoint() {
    return this.o.endpoint ?? { kind: "tcp" as const, host: "127.0.0.1", port: 0 };
  }
  async close() {}
}

/** An Isolation that records `ensure`/`stop`/`remove` and hands each harness start a FakeTransport. */
export class FakeIsolation implements RunnerIsolation {
  readonly capabilities: IsolationCapabilities;
  readonly ensureCalls: WorkloadSpec[] = [];
  readonly stopCalls: WorkloadRef[] = [];
  readonly removeCalls: WorkloadRef[] = [];
  readonly transports: {
    workload: Workload;
    spec: AgentRuntimeSpec;
    args: string[];
    transport: FakeTransport;
  }[] = [];
  /** The live workloads by owner id: `ensure` adds, `remove` deletes, `stop` marks stopped. */
  readonly workloads = new Map<string, { workload: Workload; running: boolean }>();
  /** What `probeHarness` answers; a version by default. */
  probe: ProbeResult = { ok: true, version: "0.0.0-fake" };
  checks: RunnerCheck[] = [];
  /** The next transport's options (exit on stdin EOF, a scripted peer); applied to each `transport` call. */
  transportOptions: ConstructorParameters<typeof FakeTransport>[0] = {};

  constructor(
    readonly kind: "host" | "docker",
    capabilities?: Partial<IsolationCapabilities>,
  ) {
    this.capabilities = { ...CAPABILITIES[kind], ...capabilities };
  }

  async ensure(w: WorkloadSpec, signal: AbortSignal) {
    signal.throwIfAborted();
    this.ensureCalls.push(w);
    const existing = this.workloads.get(w.ownerId);
    const workload: Workload = existing?.workload ?? {
      ownerId: w.ownerId,
      ownerRef: w.ownerRef,
      cwd: `/fake/${w.ownerRef}`,
      driveRoot: `/fake/${w.ownerRef}/drive`,
      home: `/fake/${w.ownerRef}/home`,
      ...(this.kind === "docker" ? { containerId: `fake-${randomUUID()}` } : {}),
    };
    this.workloads.set(w.ownerId, { workload, running: true });
    return workload;
  }
  transport(workload: Workload, spec: AgentRuntimeSpec, args: string[]) {
    const transport = new FakeTransport(this.transportOptions);
    this.transports.push({ workload, spec, args, transport });
    return transport;
  }
  async stop(owner: WorkloadRef): Promise<StopResult> {
    this.stopCalls.push(owner);
    const entry = this.workloads.get(owner.ownerId);
    if (!entry) return undefined;
    entry.running = false;
    return this.kind === "docker" ? { container: "stopped" } : { killedProcesses: 0 };
  }
  async remove(owner: WorkloadRef) {
    this.removeCalls.push(owner);
    this.workloads.delete(owner.ownerId);
  }
  async list(): Promise<WorkloadInfo[]> {
    return [...this.workloads.values()].map(({ workload, running }) => ({
      ownerId: workload.ownerId,
      ownerRef: workload.ownerRef,
      running,
      complete: true as const,
    }));
  }
  async probeHarness(_h: HarnessId, _image?: string) {
    return this.probe;
  }
  async check() {
    return this.checks;
  }
}

export class FakeRunner implements Runner {
  constructor(
    readonly id: string,
    readonly name: string,
    readonly connection: FakeConnection,
    readonly isolation: FakeIsolation,
  ) {}
}

/**
 * A runner for tests: This machine with the given isolation, recording workload calls and handing out fake-harness
 * transports. The browser stays absent until PR7 gives `RunnerBrowser` a shape.
 */
export function createFakeRunner(o: {
  isolation: "host" | "docker";
  capabilities?: Partial<IsolationCapabilities>;
  id?: string;
  name?: string;
  connection?: ConstructorParameters<typeof FakeConnection>[0];
}): FakeRunner {
  return new FakeRunner(
    o.id ?? randomUUID(),
    o.name ?? (o.isolation === "host" ? "This machine (Host)" : "This machine (Docker)"),
    new FakeConnection(o.connection),
    new FakeIsolation(o.isolation, o.capabilities),
  );
}
