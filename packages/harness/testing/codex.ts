import {
  appendFileSync,
  chmodSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

/** A slice of `fixtures/codex/<fixture>.jsonl`: `fixture` is the path without `.jsonl` (`main`, `synthetic/compact`),
 *  `lines` the 1-based inclusive range. Only the `<<` (server to client) records replay. */
export type FakeCodexSlice = { fixture: string; lines: [number, number] };
export type FakeCodexStep =
  | { emit: FakeCodexSlice }
  | { sleep: number }
  /** A server request the fake waits on the client to answer. `$THREAD` / `$TURN` in the params become the issued ids. */
  | { serverRequest: { method: string; params: unknown } }
  /** A notification written as given (`$THREAD` / `$TURN` in the params become the issued ids). */
  | { notify: { method: string; params: unknown } }
  /** Stops here until the turn is interrupted. */
  | { hang: true };
export interface FakeCodexScenario {
  /** Replayed after `turn/start` answers. */
  onTurn: FakeCodexStep[];
  onSteer?: FakeCodexStep[];
  /** Replayed after `turn/interrupt` answers; by default the fake emits `turn/completed {status:"interrupted"}`. */
  onInterrupt?: FakeCodexStep[];
  /** Replayed on a turn the fake starts for `thread/compact/start`. */
  onCompact?: FakeCodexStep[];
  /** Device sign-in: what `account/login/start {type:"chatgptDeviceCode"}` answers, and the `account/login/completed`
   *  params (without `loginId`) sent `completedAfterMs` (default 20) later; none means the fake never completes. */
  login?: {
    start: unknown;
    completed?: { success: boolean; error: string | null };
    completedAfterMs?: number;
  };
  /** The `data` of `model/list`. */
  models?: unknown[];
  /** #425: a `brownie` MCP server on every thread, `ready` `connectAfterMs` after the thread starts (logged as
   *  `mcp_connected`); `mcpServerStatus/list` for it answers then. None by default: the list is empty. */
  brownieMcp?: { connectAfterMs: number };
}
export type FakeCodexLogEntry =
  | { kind: "start"; argv: string[]; env: Record<string, string> }
  | { kind: "rpc"; method: string; params: unknown }
  /** The client's answer to a server request. */
  | { kind: "response"; id: string | number; result?: unknown; error?: unknown }
  | { kind: "mcp_connected" }
  | { kind: "exit"; code: number };

export interface FakeCodex {
  /** An executable to pass as the spec's bin / BROWNIE_CODEX_BIN. */
  bin: string;
  dir: string;
  /** What `initialize` answers as `codexHome`: the child's `CODEX_HOME` when it has one, else a path under `dir`. */
  codexHomeOf(): string;
  log(): FakeCodexLogEntry[];
  /** Mark a thread id as resumable (as if a previous run created it). */
  knownThread(id: string): void;
  /**
   * Removes the directory this call created (its wrapper holds the test env in plaintext), idempotent. A `dir` the
   * caller passed is the caller's to remove. Every test calls it (`onTestFinished`/`afterAll`): the run's teardown fails
   * on a `fake-codex-*` directory left behind (#249).
   */
  cleanup(): void;
}

const FAKE = fileURLToPath(new URL("./fake-codex.mjs", import.meta.url));
const SCENARIOS = fileURLToPath(new URL("./codex-scenarios/", import.meta.url));

/** Writes a wrapper script that sets the fake's config and execs it (`<dir>/codex`). The agent env is an allowlist, so
 *  config can't travel through the child env; the wrapper carries it instead. Needs no network and no key. */
export function createFakeCodex(opts: {
  scenario: string | FakeCodexScenario;
  dir?: string;
  /** Extra env the wrapper exports (the child env is an allowlist, so tests can't pass it directly). */
  env?: Record<string, string>;
}): FakeCodex {
  const dir = opts.dir ?? mkdtempSync(path.join(tmpdir(), "fake-codex-"));
  const threadsDir = path.join(dir, "threads");
  mkdirSync(threadsDir, { recursive: true });
  const scenarioPath =
    typeof opts.scenario === "string"
      ? path.join(SCENARIOS, `${opts.scenario}.json`)
      : path.join(dir, "scenario.json");
  if (typeof opts.scenario !== "string") {
    writeFileSync(scenarioPath, JSON.stringify(opts.scenario));
  }
  const bin = path.join(dir, "codex");
  // Test-only: env values land in plaintext in this wrapper, which lives in a mkdtemp dir under tmpdir().
  const extraEnv = Object.entries(opts.env ?? {})
    .map(([k, v]) => `export ${k}='${v.replaceAll("'", "'\\''")}'\n`)
    .join("");
  writeFileSync(
    bin,
    `#!/bin/sh\n${extraEnv}FAKE_CODEX_SCENARIO='${scenarioPath}' FAKE_CODEX_DIR='${dir}' exec '${process.execPath}' '${FAKE}' "$@"\n`,
  );
  chmodSync(bin, 0o755);
  return {
    bin,
    dir,
    codexHomeOf: () => opts.env?.CODEX_HOME ?? path.join(dir, "codex-home"),
    log: () => readLog(dir),
    knownThread: (id) => appendFileSync(path.join(threadsDir, id), ""),
    cleanup: () => {
      if (!opts.dir) rmSync(dir, { recursive: true, force: true });
    },
  };
}

function readLog(dir: string): FakeCodexLogEntry[] {
  try {
    return readFileSync(path.join(dir, "log.jsonl"), "utf8")
      .split("\n")
      .filter(Boolean)
      .map((l) => JSON.parse(l));
  } catch {
    return [];
  }
}
