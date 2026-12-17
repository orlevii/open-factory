import type { ExitInfo } from "./types.ts";

export interface DriverLog {
  debug(obj: object, msg: string): void;
  warn(obj: object, msg: string): void;
  error(obj: object, msg: string): void;
}
export const silent: DriverLog = { debug() {}, warn() {}, error() {} };

/** #425: how long a process's first input waits for the Brownie MCP server to connect before it is sent anyway. */
export const MCP_READY_TIMEOUT_MS = 10_000;
/** The Brownie MCP server's name in every agent's MCP config (reserved: a profile can't use it). */
export const BROWNIE_MCP_SERVER = "brownie";
/** What a process logs when that wait runs out. */
export const MCP_NOT_READY_MSG =
  "Brownie MCP server still not connected: sending the first input anyway";

const STDERR_LINES = 50;
const STDERR_BYTES = 8 * 1024;

/** Resolves with the exit info, or undefined after `ms`. The timer is cleared as soon as the race settles,
 *  so it never keeps the process alive after the child is gone. */
export async function exitWithin(
  exit: Promise<ExitInfo>,
  ms: number,
): Promise<ExitInfo | undefined> {
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<undefined>((r) => {
    timer = setTimeout(() => r(undefined), ms);
  });
  try {
    return await Promise.race([exit, timeout]);
  } finally {
    clearTimeout(timer);
  }
}

/** Keeps the last STDERR_LINES lines / STDERR_BYTES bytes (UTF-8). An over-long line is cut to its tail. */
export class StderrTail {
  private lines: string[] = [];
  private sizes: number[] = [];
  private bytes = 0;

  push(line: string): void {
    let size = Buffer.byteLength(line);
    if (size > STDERR_BYTES) {
      // Keep the tail; a cut may split a multi-byte char, which decodes to U+FFFD at the start only.
      line = Buffer.from(line)
        .subarray(size - STDERR_BYTES)
        .toString();
      size = Buffer.byteLength(line);
    }
    this.lines.push(line);
    this.sizes.push(size);
    this.bytes += size;
    while (
      this.lines.length > 1 &&
      (this.lines.length > STDERR_LINES || this.bytes > STDERR_BYTES)
    ) {
      this.lines.shift();
      this.bytes -= this.sizes.shift() ?? 0;
    }
  }

  toString(): string {
    return this.lines.join("\n");
  }
}
