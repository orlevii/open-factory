import type { FastifyBaseLogger } from "fastify";
import { CdpClient } from "./cdp-client.ts";
import type { BrowserEndpoint } from "./manager.ts";

/** The attach's own commands: a browser that never answers them fails the attach instead of leaving it pending. */
const SETUP_TIMEOUT_MS = 5000;

/**
 * The factory's one CDP connection to an awake browser (spec §5, T15): downloads now; the brand list, tabs, capture
 * and input build on `cdp` (PR 3, PR 4). Never sends Runtime.enable, Console.*, Log.enable or Debugger.*.
 */
export class BrowserController {
  private readonly drops = new Set<() => void>();
  /** close() or dispose() was called: the connection's end is expected, not a drop. */
  private ending = false;
  /** The connection already ended by itself: a listener registered now is told at once. */
  private dropped = false;

  private constructor(
    readonly cdp: CdpClient,
    private readonly log: FastifyBaseLogger,
  ) {
    cdp.onClose(() => {
      if (this.ending) return;
      this.dropped = true;
      for (const fn of [...this.drops]) this.fire(fn);
    });
  }

  /** Connects through the forwarder and sets downloads to the agent's folder. Rejects (and closes) on any failure. */
  static async attach(
    e: BrowserEndpoint,
    o: { downloadsDir: string; log: FastifyBaseLogger },
  ): Promise<BrowserController> {
    const cdp = await CdpClient.connect(e);
    const c = new BrowserController(cdp, o.log);
    try {
      await withTimeout(
        cdp.send("Browser.setDownloadBehavior", {
          behavior: "allow",
          downloadPath: o.downloadsDir,
          eventsEnabled: false,
        }),
        SETUP_TIMEOUT_MS,
        "Browser.setDownloadBehavior timed out",
      );
    } catch (err) {
      c.dispose();
      throw err;
    }
    return c;
  }

  /**
   * `Browser.close`: resolves on its answer or when the connection ends (Chromium often goes before it answers).
   * The caller bounds the wait by the container's exit.
   */
  async close(): Promise<void> {
    this.ending = true;
    try {
      await this.cdp.send("Browser.close");
    } catch {
      // The connection closed first: the browser is going.
    }
  }

  /**
   * The connection ended without `close()` or `dispose()` (a crash, the last tab closed). Registered after such a drop,
   * `fn` runs at once (and only then), so a drop between the attach and this call is never missed.
   */
  onDrop(fn: () => void): () => void {
    if (this.dropped) {
      this.fire(fn);
      return () => {};
    }
    this.drops.add(fn);
    return () => this.drops.delete(fn);
  }

  private fire(fn: () => void) {
    try {
      fn();
    } catch (err) {
      this.log.error({ err }, "browser controller drop listener failed");
    }
  }

  /** Ends the connection without closing the browser. */
  dispose(): void {
    this.ending = true;
    this.cdp.close();
  }
}

function withTimeout<T>(p: Promise<T>, ms: number, message: string): Promise<T> {
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error(message)), ms);
    t.unref?.();
    p.then(
      (v) => {
        clearTimeout(t);
        resolve(v);
      },
      (err: unknown) => {
        clearTimeout(t);
        reject(err);
      },
    );
  });
}
