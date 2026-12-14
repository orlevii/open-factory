// The launch seam of `bwn run` (spec §5.6): the command depends only on `Launched`, so a
// pty launcher for the tty case can sit beside `launchPipes` without touching the fetch,
// the scrubber or the exit handling.
import { spawn } from "node:child_process";
import type { Readable } from "node:stream";
import { RunError } from "./fetch-secrets.ts";

export type Exit = { code: number | null; signal: NodeJS.Signals | null };

export type Launched = {
  stdout: Readable;
  stderr: Readable;
  kill(sig: NodeJS.Signals): void;
  /** Resolves when the child exits; rejects with a RunError when it could not start. */
  exited: Promise<Exit>;
};

export type Launcher = (command: string, args: string[], env: Record<string, string>) => Launched;

// Never Node's own error text: it can quote the env or the arguments.
function startError(command: string, code: string | undefined): RunError {
  if (code === "ENOENT") return new RunError(`bwn run: ${command}: command not found.`, 127);
  if (code === "EACCES") return new RunError(`bwn run: ${command}: permission denied.`, 126);
  return new RunError(`bwn run: ${command}: can't run it.`, 125);
}

/** stdin inherited, stdout and stderr piped, no shell; the command is resolved on env.PATH. */
export const launchPipes: Launcher = (command, args, env) => {
  let child: ReturnType<typeof spawn>;
  try {
    child = spawn(command, args, { stdio: ["inherit", "pipe", "pipe"], shell: false, env });
  } catch (e) {
    // Synchronous refusals (an invalid argument, a NUL byte): no message is echoed.
    throw startError(command, (e as NodeJS.ErrnoException).code);
  }
  const { stdout, stderr } = child;
  if (!stdout || !stderr) throw startError(command, undefined);
  const exited = new Promise<Exit>((resolve, reject) => {
    let started = false;
    child.once("spawn", () => {
      started = true;
    });
    // 'error' before 'spawn' is a failed start; later ones (a failed kill) change nothing.
    child.on("error", (e: NodeJS.ErrnoException) => {
      if (!started) reject(startError(command, e.code));
    });
    child.once("exit", (code, signal) => resolve({ code, signal }));
  });
  return {
    stdout,
    stderr,
    kill(sig) {
      try {
        child.kill(sig);
      } catch {
        // Already gone.
      }
    },
    exited,
  };
};
