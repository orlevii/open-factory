// Streaming scrubber for `bwn run` (spec §5.4): replaces every pattern in a byte stream
// with its label, catching values split across writes with an overlap buffer.
//
// At each position the longest pattern that matches wins, scanning left to right and
// resuming after a match. When the input runs out at a position that is still a proper
// prefix of some pattern (including a position where a shorter pattern already matches
// but a longer one could still complete), everything from that position on is held back
// and rescanned with the next chunk. The held tail is flushed, scrubbed, on end() or after
// idleMs without a push. The idle clock only runs while the reader is live: pause() stops it
// while the reader can't read (back-pressure), resume() restarts it in full. A fired timer
// defers its flush by a setImmediate, so data that was already readable (bwn's event loop
// was blocked) is pushed first and cancels it. Buffers only: bytes are never decoded.

import type { Pattern } from "./patterns.ts";

export type ScrubberOptions = { idleMs?: number };

export class Scrubber {
  /** Patterns by first byte, longest first (the order buildPatterns returns). */
  private readonly index = new Map<number, Pattern[]>();
  private readonly idleMs: number;
  private held: Buffer = Buffer.alloc(0);
  private timer: ReturnType<typeof setTimeout> | undefined;
  private deferred: ReturnType<typeof setImmediate> | undefined;
  /** Bumped by every push, pause and end: a deferred flush from an older generation is void. */
  private generation = 0;
  private paused = false;
  private ended = false;

  constructor(
    patterns: Pattern[],
    private readonly out: (b: Buffer) => void,
    opts: ScrubberOptions = {},
  ) {
    this.idleMs = opts.idleMs ?? 100;
    const sorted = patterns
      .filter((p) => p.bytes.length > 0)
      .sort((a, b) => b.bytes.length - a.bytes.length);
    for (const p of sorted) {
      const first = p.bytes[0] as number;
      const list = this.index.get(first);
      if (list) list.push(p);
      else this.index.set(first, [p]);
    }
  }

  push(chunk: Buffer): void {
    if (this.ended) throw new Error("Scrubber: push after end");
    this.clearTimer();
    if (chunk.length === 0 && this.held.length === 0) return;
    const data = this.held.length === 0 ? chunk : Buffer.concat([this.held, chunk]);
    this.held = Buffer.alloc(0);
    this.scan(data, false);
    this.arm();
  }

  /** The reader is stalled (its source paused): no idle flush until resume(). */
  pause(): void {
    this.paused = true;
    this.clearTimer();
  }

  /** The reader reads again: a held tail gets a fresh idleMs. */
  resume(): void {
    if (!this.paused) return;
    this.paused = false;
    this.arm();
  }

  end(): void {
    if (this.ended) return;
    this.clearTimer();
    this.flush();
    this.ended = true;
  }

  private flush(): void {
    if (this.held.length === 0) return;
    const data = this.held;
    this.held = Buffer.alloc(0);
    this.scan(data, true);
  }

  private arm(): void {
    if (this.ended || this.paused || this.held.length === 0 || this.timer !== undefined) return;
    this.timer = setTimeout(() => {
      this.timer = undefined;
      const generation = this.generation;
      // Let the poll phase deliver data that is already readable before giving up on it.
      this.deferred = setImmediate(() => {
        this.deferred = undefined;
        if (generation === this.generation && !this.paused && !this.ended) this.flush();
      });
    }, this.idleMs);
  }

  /** Stops the idle timer and voids a deferred flush. */
  private clearTimer(): void {
    this.generation++;
    if (this.timer !== undefined) {
      clearTimeout(this.timer);
      this.timer = undefined;
    }
    if (this.deferred !== undefined) {
      clearImmediate(this.deferred);
      this.deferred = undefined;
    }
  }

  /**
   * Scrubs data and emits it in one write. Unless final, stops at the first position that
   * might still start a match once more bytes arrive and keeps the rest in `held`.
   */
  private scan(data: Buffer, final: boolean): void {
    const parts: Buffer[] = [];
    let emitFrom = 0;
    let i = 0;
    const n = data.length;
    scan: while (i < n) {
      const candidates = this.index.get(data[i] as number);
      if (candidates === undefined) {
        i++;
        continue;
      }
      const remaining = n - i;
      for (const p of candidates) {
        const len = p.bytes.length;
        if (len <= remaining) {
          if (data.compare(p.bytes, 0, len, i, i + len) === 0) {
            if (i > emitFrom) parts.push(data.subarray(emitFrom, i));
            parts.push(p.label);
            i += len;
            emitFrom = i;
            continue scan;
          }
        } else if (!final && p.bytes.compare(data, i, n, 0, remaining) === 0) {
          // A longer pattern may still complete here: hold from i, even if a shorter
          // pattern matches now, so the longest match wins across chunks too.
          this.held = Buffer.from(data.subarray(i));
          break scan;
        }
      }
      i++;
    }
    const end = this.held.length > 0 ? n - this.held.length : n;
    if (end > emitFrom) parts.push(data.subarray(emitFrom, end));
    if (parts.length === 1) this.out(parts[0] as Buffer);
    else if (parts.length > 1) this.out(Buffer.concat(parts));
  }
}
