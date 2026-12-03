import { Duplex, type Readable, type Writable } from "node:stream";
import type { ExecStream } from "../runtime/docker/client.ts";

/**
 * Viewport spec §4.4 (D13): the script a Docker agent's viewport exec runs with `node -e`. A fixed constant: the port is
 * its one argv (`process.argv[1]` under `-e`), validated by the caller and never interpolated into the code. It pipes
 * the exec's stdin and stdout to the container's own loopback, and exits when either side ends.
 */
export const VIEWPORT_BRIDGE =
  'const s=require("net").connect(+process.argv[1],"127.0.0.1");process.stdin.pipe(s);s.pipe(process.stdout);s.on("error",()=>process.exit(1));s.on("close",()=>process.exit(0))';

/** `Duplex.from({readable, writable})` with Node streams, as Node documents it; @types/node types the pair as web streams
 *  only. */
const duplexOfPair = Duplex.from as unknown as (pair: {
  readable: Readable;
  writable: Writable;
}) => Duplex;

/**
 * The exec as one Duplex: its stdin is what we write (backpressure through `Duplex.from`), its demuxed stdout what we
 * read. stderr is drained, and its first write reported through `onStderr` with no content (it could hold anything the
 * page or the agent put there). Closing either end calls `closeStdin()`, so the bridge sees EOF and exits: our end
 * closing (the route's close), its stdout ending (the stream server closed) or failing. The exec ending (the bridge
 * exited, or the container stopped under it) tears our end down, so a reader never waits on a dead exec.
 */
export function bridgeDuplex(exec: ExecStream, onStderr: () => void): Duplex {
  let reported = false;
  exec.stderr.on("data", () => {
    if (reported) return;
    reported = true;
    onStderr();
  });
  // Destroying the Duplex destroys both sides with an AbortError: theirs to swallow, or it would be an uncaught
  // 'error' on the exec's socket. Our end reports its own errors.
  exec.stderr.on("error", () => {});
  exec.stdin.on("error", () => {});
  exec.stdout.on("error", () => {});
  const duplex = duplexOfPair({ writable: exec.stdin, readable: exec.stdout });
  // A plain destroy() of a Duplex.from emits an AbortError on it; a close is not a failure (a local socket's destroy
  // emits none). Callers still see real errors through their own listeners.
  duplex.on("error", () => {});
  let stdinClosed = false;
  const closeStdin = () => {
    if (stdinClosed) return;
    stdinClosed = true;
    try {
      exec.closeStdin();
    } catch {
      // Already gone: nothing left to tell.
    }
  };
  duplex.once("close", closeStdin);
  exec.stdout.once("end", () => {
    closeStdin();
    duplex.end();
  });
  exec.stdout.once("error", () => {
    closeStdin();
    duplex.destroy();
  });
  // After stdout's own end has had its turn: what it carried is read before our end goes.
  const ended = () =>
    setImmediate(() => {
      closeStdin();
      duplex.destroy();
    });
  void exec.exit.then(ended, ended);
  return duplex;
}
