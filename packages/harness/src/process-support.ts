import type { ExitInfo } from "./types.ts";

export interface DriverLog {
  debug(obj: object, msg: string): void;
  warn(obj: object, msg: string): void;
  error(obj: object, msg: string): void;
}
export const silent: DriverLog = { debug() {}, warn() {}, error() {} };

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
