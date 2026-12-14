// `bwn run [--env TARGET=NAME]... [--] <command> [args...]` (spec §5.3): runs a command
// with every granted secret in its env and scrubs the values (and the agent token) from
// its stdout and stderr. Values live in memory only.
import os from "node:os";
import type { Readable, Writable } from "node:stream";
import { ENV_NAME, isStrictEnvDisplayName } from "@brownie/shared";
import type { Io } from "../commands.ts";
import { fetchSecrets, RunError } from "../run/fetch-secrets.ts";
import { type Exit, type Launcher, launchPipes } from "../run/launch.ts";
import { buildPatterns, type Pattern } from "../run/patterns.ts";
import { Scrubber } from "../run/scrubber.ts";

const USAGE = "bwn run [--env TARGET=NAME]... [--] <command> [args...]";
const TOKEN_NAME = "BROWNIE_AGENT_TOKEN";
/** Never passed to the child: the token, and the browser CDP headers that embed it. */
const DROPPED = new Set([TOKEN_NAME, "AGENT_BROWSER_CDP_HEADERS"]);
/** After a termination signal, how long a dead child's pipes may still deliver its output. */
const SIGNALLED_DRAIN_GRACE_MS = 500;

const usage = (why: string): RunError => new RunError(`bwn run: ${why} Usage: ${USAGE}`, 125);
const fail = (message: string): RunError => new RunError(`bwn run: ${message}`, 125);

type Alias = { target: string; name: string };
type Parsed = { aliases: Alias[]; command: string; args: string[] };

/** Leading `--env TARGET=NAME` (or `--env=TARGET=NAME`) pairs, an optional `--`, then the command. */
export function parseRunArgs(argv: string[]): Parsed {
  const aliases: Alias[] = [];
  let i = 0;
  while (i < argv.length) {
    const a = argv[i] as string;
    let spec: string | undefined;
    if (a === "--") {
      i++;
      break;
    }
    if (a === "--env") {
      spec = argv[i + 1];
      i += 2;
    } else if (a.startsWith("--env=")) {
      spec = a.slice("--env=".length);
      i++;
    } else if (a.startsWith("-")) {
      throw usage("unknown option (put -- before a command that starts with -).");
    } else {
      break;
    }
    const eq = spec?.indexOf("=") ?? -1;
    const target = spec?.slice(0, eq) ?? "";
    const name = spec?.slice(eq + 1) ?? "";
    if (eq < 1 || !ENV_NAME.test(target) || !ENV_NAME.test(name)) {
      throw usage("--env needs TARGET=NAME, both variable names.");
    }
    if (target.startsWith("BROWNIE_")) throw usage("--env can't set a BROWNIE_ variable.");
    aliases.push({ target, name });
  }
  const [command, ...args] = argv.slice(i);
  if (!command) throw usage("no command given.");
  return { aliases, command, args };
}

/**
 * Copies a child's stream through its own scrubber into bwn's matching stream. Resolves on
 * the source's 'close', after the scrubber's final flush. Never throws: if the destination
 * breaks (EPIPE) or closes, the source is destroyed so the child gets EPIPE/SIGPIPE on its
 * next write, as it would without bwn, and is never left paused. Back-pressure: a full
 * destination pauses the source and the scrubber's idle flush with it, so a held value
 * prefix is never flushed raw just because bwn stopped reading.
 */
function pump(src: Readable, dest: Writable, patterns: Pattern[]): Promise<void> {
  return new Promise((resolve) => {
    let broken = false;
    let waiting = false;
    const breakOff = () => {
      if (broken) return;
      broken = true;
      src.destroy();
    };
    // Left attached: a late EPIPE (after this run) must not become an uncaught error.
    dest.on("error", breakOff);
    // A destination can close with neither 'drain' nor 'error' (destroyed): never stay paused.
    dest.once("close", breakOff);
    // Node resumes a child's stdio by itself once the child exits (to flush its pipes), so
    // after the exit the source may flow again before 'drain': back-pressure isn't
    // guaranteed from then on. The scrubber stays paused until 'drain' either way.
    const write = (b: Buffer) => {
      if (broken) return;
      try {
        if (!dest.write(b) && !waiting) {
          waiting = true;
          src.pause();
          scrubber.pause();
          dest.once("drain", () => {
            waiting = false;
            scrubber.resume();
            if (!broken) src.resume();
          });
        }
      } catch {
        breakOff();
      }
    };
    const scrubber: Scrubber = new Scrubber(patterns, write);
    src.on("data", (chunk: Buffer) => scrubber.push(chunk));
    // A stream may close without 'end' (destroyed): the held tail is still flushed, scrubbed.
    src.once("close", () => {
      scrubber.end();
      resolve();
    });
  });
}

function exitCode({ code, signal }: Exit): number {
  if (signal) return 128 + (os.constants.signals[signal] ?? 0);
  return code ?? 1;
}

export async function runCommand(
  argv: string[],
  io: Io,
  launch: Launcher = launchPipes,
): Promise<number> {
  try {
    return await runChild(argv, io, launch);
  } catch (e) {
    if (e instanceof RunError) throw e;
    // Never the error's own text: it can quote the env or the arguments.
    throw fail("something went wrong.");
  }
}

async function runChild(argv: string[], io: Io, launch: Launcher): Promise<number> {
  const proc = io.proc;
  if (!proc) throw fail("needs a process to run in.");
  const { aliases, command, args } = parseRunArgs(argv);

  const secrets = await fetchSecrets(io.env, io.fetch);
  const token = io.env[TOKEN_NAME] as string; // fetchSecrets refuses to run without it
  const values = new Map<string, string>();
  for (const { name, value } of secrets) {
    // The env can't carry these, and a reserved name would let a value pose as the token.
    if (!ENV_NAME.test(name) || name.startsWith("BROWNIE_") || DROPPED.has(name)) {
      throw fail("Brownie sent an unexpected answer.");
    }
    if (value.includes("\0")) {
      const which = isStrictEnvDisplayName(name) ? name : "a secret";
      throw fail(`${which} has a value the environment can't carry.`);
    }
    values.set(name, value);
  }
  for (const { name } of aliases) {
    if (!values.has(name)) throw fail(`no granted secret named ${name}.`);
  }

  // Granted secrets first and the token last, so a secret sharing the token's value keeps
  // its own name in the output.
  const { patterns, unmasked } = buildPatterns([...secrets, { name: TOKEN_NAME, value: token }]);
  for (const name of new Set(unmasked)) {
    if (name === TOKEN_NAME) continue;
    const which = isStrictEnvDisplayName(name) ? name : "a secret";
    io.err(`bwn run: ${which} is shorter than 6 characters, so it isn't masked in output.`);
  }

  const env: Record<string, string> = {};
  for (const [k, v] of Object.entries(io.env)) {
    if (v !== undefined && !DROPPED.has(k)) env[k] = v;
  }
  for (const [name, value] of values) env[name] = value;
  for (const { target, name } of aliases) env[target] = values.get(name) as string;

  const child = launch(command, args, env);
  const disposers: (() => void)[] = [];
  try {
    // Once the child has exited, what still holds its pipes is something it left behind (a
    // background job): a signal then stops the drain instead of waiting on that job. Closing
    // the pipes ends both scrubbers, so their held tails are still flushed, scrubbed, and
    // bwn returns the child's own exit status. A harness sends one SIGTERM only, so a
    // termination signal received while the child still ran counts too: once the child
    // exits, its last output gets a short grace, then the drain stops.
    let childExited = false;
    let terminating = false;
    const stopDrain = () => {
      child.stdout.destroy();
      child.stderr.destroy();
    };
    // Registered in the same tick as the launch, so no signal falls in between.
    const on = (sig: NodeJS.Signals, toChild: boolean) =>
      disposers.push(
        proc.onSignal(sig, () => {
          if (childExited) stopDrain();
          else if (toChild) {
            terminating = true;
            child.kill(sig);
          }
        }),
      );
    on("SIGTERM", true);
    on("SIGHUP", true);
    // On a terminal the key press already reaches the child (same process group): bwn only
    // has to stay alive until the child exits and its output drains.
    on("SIGINT", !proc.stdinIsTTY);
    on("SIGQUIT", !proc.stdinIsTTY);
    const drained = Promise.all([
      pump(child.stdout, proc.stdout, patterns),
      pump(child.stderr, proc.stderr, patterns),
    ]);
    let exit: Exit;
    try {
      exit = await child.exited;
    } catch (e) {
      stopDrain();
      await drained;
      throw e;
    }
    childExited = true;
    if (terminating) {
      const grace = setTimeout(stopDrain, SIGNALLED_DRAIN_GRACE_MS);
      disposers.push(() => clearTimeout(grace));
    }
    await drained;
    return exitCode(exit);
  } finally {
    for (const dispose of disposers) dispose();
  }
}
