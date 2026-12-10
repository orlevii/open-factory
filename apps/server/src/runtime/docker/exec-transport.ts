import { createInterface } from "node:readline";
import type { Readable } from "node:stream";
import {
  AsyncQueue,
  ProcessNotRunningError,
  type Transport,
  type TransportExit,
  type TransportFactory,
} from "@open-factory/harness";
import type { HarnessId } from "@open-factory/shared";
import type { WorkspaceHosts } from "../workspace-host.ts";
import type { DockerClient, ExecStream } from "./client.ts";
import type { ContainerManager } from "./containers.ts";

/** Lives in the container's own `/tmp`: `/run/open-factory` is root-owned and not writable by `agent` (V4). */
export const HARNESS_PID_FILE = "/tmp/open-factory-harness.pid";
/** A fixed script (spec §11.3): the harness path and its arguments are argv entries (`$0`, `$@`), never interpolated. */
export const HARNESS_WRAPPER = `echo $$ > ${HARNESS_PID_FILE} && exec "$0" "$@"`;
/** The entrypoint's privilege drop (images/base/entrypoint.sh) sets these; every Docker exec sets them explicitly. */
const AGENT_HOME = "/home/agent";
const AGENT_IDENTITY_ENV = {
  HOME: AGENT_HOME,
  USER: "agent",
  LOGNAME: "agent",
  SHELL: "/bin/bash",
} as const;
/** Empties each `$HOME/<path>` (argv entries, never interpolated) as the agent, before the harness starts. */
export const HOME_SCRUB = 'for p in "$@"; do rm -rf -- "$HOME/$p"; done';
const SCRUB_FAILED = "Could not clear the harness's user folders in the container.";
/** terminate never hangs a stop on a daemon that doesn't answer: past this it reports failure. */
export const TERMINATE_BOUND_MS = 5_000;

/** A positive pid of at most 10 digits, nothing else (fails closed on anything the agent could have written). */
export function parsePid(s: string): number | undefined {
  const t = s.trim();
  return /^[1-9][0-9]{0,9}$/.test(t) ? Number(t) : undefined;
}

/** The exec env: the caller's env with the identity variables on top (explicit values win for those four). */
const identityEnv = (extra: Readonly<Record<string, string>> = {}): string[] =>
  Object.entries({ ...extra, ...AGENT_IDENTITY_ENV }).map(([k, v]) => `${k}=${v}`);

const lines = (input: Readable, queue: AsyncQueue<string>) =>
  new Promise<void>((resolve) => {
    const rl = createInterface({ input });
    rl.on("line", (l) => queue.push(l));
    rl.on("close", resolve);
    // A stream error must not crash the server; closing still lets `exit` settle.
    rl.on("error", () => rl.close());
  });

/**
 * The harness in the agent's container through one hijacked `docker exec -i -u <uid>:<gid> -w <workdir>` (spec §11.3).
 * Every Docker exec (the harness, the home scrub, the terminate's execs) runs as the numeric ids with the identity env.
 * Uses `spec.docker.containerId`, `spec.docker.bin`, `spec.cwd` and `spec.env` (the complete exec env).
 */
export function dockerTransport(d: {
  docker: DockerClient;
  containers: ContainerManager;
  /** The `/proc/<pid>/comm` of the process terminate may signal: the adapter's `binary.name`. */
  commOf: (harnessId: HarnessId) => string;
  /**
   * Folders under the container user's home the harness reads on its own (Codex's user-scope skills, spec §13.2),
   * emptied before every start so nothing the agent planted there persists into the next process. None: no exec.
   */
  homeScrubOf?: (harnessId: HarnessId) => readonly string[];
  /** The workspace owner of an agent's process (B1): the container and its home are the owner's. */
  ownerOf?: (agentId: string) => string;
  /**
   * The live processes of each workspace (B1). A process that joined a workspace another process was already live in
   * skips the home scrub: that home is in use. Absent: every start scrubs.
   */
  hosts?: Pick<WorkspaceHosts, "joined">;
}): TransportFactory {
  return (spec, args): Transport => {
    const stdout = new AsyncQueue<string>();
    const stderr = new AsyncQueue<string>();
    let settled = false;
    let inputEnded = false;
    let resolveExit!: (e: TransportExit) => void;
    const exit = new Promise<TransportExit>((r) => {
      resolveExit = r;
    });
    const settle = (e: TransportExit) => {
      if (settled) return;
      settled = true;
      stdout.end();
      stderr.end();
      resolveExit(e);
    };

    const container = spec.docker;
    const scrub = d.homeScrubOf?.(spec.harness.id) ?? [];
    const owner = d.ownerOf?.(spec.agentId) ?? spec.agentId;
    const scrubbed = async (id: string) => {
      if (scrub.length === 0) return;
      // Only the first live process of the workspace scrubs, so a start never empties a home another process uses.
      if (d.hosts?.joined(owner, spec.agentId)) return;
      const r = await d.docker.execRun(id, {
        cmd: ["sh", "-c", HOME_SCRUB, "sh", ...scrub],
        user: d.containers.execUser(),
        env: identityEnv(),
      });
      if (r.code !== 0) throw new Error(SCRUB_FAILED);
    };
    const started: Promise<ExecStream | undefined> = container
      ? scrubbed(container.containerId)
          .then(() =>
            d.docker.execStream(container.containerId, {
              cmd: ["sh", "-c", HARNESS_WRAPPER, container.bin, ...args],
              user: d.containers.execUser(),
              workdir: spec.cwd,
              env: identityEnv(spec.env),
            }),
          )
          .then(
            (s) => {
              s.stdin.on("error", () => {});
              // Every line is queued before `exit` resolves (readline closes on the demuxed stream's end).
              void Promise.all([lines(s.stdout, stdout), lines(s.stderr, stderr), s.exit]).then(
                ([, , code]) => settle({ code, signal: null }),
              );
              return s;
            },
            (err: unknown) => {
              settle({
                code: null,
                signal: null,
                spawnError: { message: err instanceof Error ? err.message : String(err) },
              });
              return undefined;
            },
          )
      : Promise.resolve().then(() => {
          settle({
            code: null,
            signal: null,
            spawnError: { message: "No container was prepared for this Docker start." },
          });
          return undefined;
        });

    const run = (cmd: string[]) => {
      if (!container) throw new Error("no container");
      return d.docker.execRun(container.containerId, {
        cmd,
        user: d.containers.execUser(),
        env: identityEnv(),
      });
    };

    /**
     * cat the pid file, parse it strictly, require comm == the harness binary, then `kill -TERM` as agent. Argv only.
     * Trust boundary: the pid file and comm are agent-controlled. A forged value can only make the factory SIGTERM
     * another `agent`-owned process in this same container (own pid namespace, no root); the stop then times out
     * and falls back to the container stop.
     * `live()` turns false once terminate's bound has passed, so a late-answering daemon gets no further exec.
     */
    const signalHarness = async (live: () => boolean): Promise<boolean> => {
      const s = await started;
      if (!s || settled || !live()) return false;
      const pid = parsePid((await run(["cat", HARNESS_PID_FILE])).stdout);
      if (!pid || !live()) return false;
      const comm = (await run(["cat", `/proc/${pid}/comm`])).stdout.trim();
      const expected = d.commOf(spec.harness.id);
      // Fail closed: an empty read or an empty expected name never matches.
      if (!comm || comm !== expected || !live()) return false;
      return (await run(["kill", "-TERM", String(pid)])).code === 0;
    };

    return {
      // The pid inside the container means nothing on the host.
      pid: undefined,
      async write(line) {
        const s = inputEnded || settled ? undefined : await started;
        if (!s || settled || inputEnded || s.stdin.writableEnded || s.stdin.destroyed)
          throw new ProcessNotRunningError();
        return new Promise<void>((resolve, reject) =>
          s.stdin.write(`${line}\n`, (err) => (err ? reject(err) : resolve())),
        );
      },
      endInput() {
        if (inputEnded) return;
        inputEnded = true;
        void started.then((s) => s?.closeStdin());
      },
      stdout,
      stderr,
      exit,
      async terminate() {
        if (settled) return false;
        // The whole body is bounded, including waiting for the exec to start: a daemon that never answers
        // can't hang the stop (spec §9.6 escalation runs after termWaitMs).
        let expired = false;
        let timer: NodeJS.Timeout | undefined;
        const timeout = new Promise<boolean>((r) => {
          timer = setTimeout(() => {
            expired = true;
            r(false);
          }, TERMINATE_BOUND_MS);
        });
        try {
          return await Promise.race([signalHarness(() => !expired), timeout]);
        } catch {
          return false;
        } finally {
          clearTimeout(timer);
        }
      },
      async forceKill() {
        // Exited already: the container may be running this agent's next process.
        if (settled) return;
        // `container.stop({t: 5})`: Docker SIGTERMs tini, and the namespace goes with it (V8).
        await d.containers.stop(spec.agentId, spec.ref);
      },
    };
  };
}
