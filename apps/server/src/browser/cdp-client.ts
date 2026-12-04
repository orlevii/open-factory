import { WebSocket } from "ws";
import type { BrowserEndpoint } from "./manager.ts";

/** The forwarder accepts the TCP connection but never upgrades: the connect fails after this. */
export const HANDSHAKE_TIMEOUT_MS = 5000;

/**
 * Never sent by the factory (spec §5.1): they make the page observable to detection scripts. `send` throws on these,
 * and on any other `Console.*` or `Debugger.*` method.
 */
export const FORBIDDEN_METHODS: readonly string[] = [
  "Runtime.enable",
  "Console.enable",
  "Log.enable",
  "Debugger.enable",
];

const forbidden = (method: string) =>
  FORBIDDEN_METHODS.includes(method) ||
  method.startsWith("Console.") ||
  method.startsWith("Debugger.");

/**
 * One `/json/version` through the forwarder with the token: its JSON body. Throws on a non-ok answer (its body
 * cancelled), a timeout or a body that isn't JSON.
 */
export async function fetchJsonVersion(
  port: number,
  token: string,
  timeoutMs: number,
): Promise<Record<string, unknown>> {
  const res = await fetch(`http://127.0.0.1:${port}/json/version`, {
    headers: { authorization: `Bearer ${token}` },
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!res.ok) {
    await res.body?.cancel();
    throw new Error(`/json/version answered ${res.status}`);
  }
  return (await res.json()) as Record<string, unknown>;
}

export class CdpError extends Error {
  constructor(
    readonly method: string,
    readonly code: number | undefined,
    message: string,
  ) {
    super(`${method}: ${message}`);
    this.name = "CdpError";
  }
}

type Pending = { method: string; resolve: (v: unknown) => void; reject: (e: Error) => void };
// biome-ignore lint/suspicious/noExplicitAny: CDP event params differ per event
type Listener = (params: any, sessionId?: string) => void;

/**
 * One WebSocket to the browser through the forwarder, with flat sessions (`sessionId` on the message). Requests are
 * keyed by ids local to this connection, sent as text frames, never compressed. Sends don't wait on each other, so
 * callers can pipeline.
 */
export class CdpClient {
  private nextId = 1;
  private readonly pending = new Map<number, Pending>();
  private readonly listeners = new Map<string, Set<Listener>>();
  private readonly closeListeners = new Set<() => void>();
  private closed = false;

  private constructor(private readonly ws: WebSocket) {
    ws.on("message", (data, isBinary) => {
      if (isBinary) return;
      this.receive(String(data));
    });
    ws.on("error", () => {}); // a close always follows
    ws.on("close", () => this.ended());
  }

  /** Opens the browser-level WebSocket with the forwarder token. Rejects (never pends) on refusal or a stuck handshake. */
  static connect(e: BrowserEndpoint): Promise<CdpClient> {
    return new Promise((resolve, reject) => {
      const ws = new WebSocket(`ws://127.0.0.1:${e.port}${e.wsPath}`, {
        headers: { authorization: `Bearer ${e.token}` },
        perMessageDeflate: false,
        handshakeTimeout: HANDSHAKE_TIMEOUT_MS,
      });
      const fail = (err?: Error) => {
        ws.off("open", opened);
        ws.terminate();
        // The reason only: the URL and headers carry nothing secret, but stay out of it anyway.
        reject(new Error(`CDP connect failed: ${err?.message ?? "closed"}`));
      };
      const failed = (err: Error) => fail(err);
      const closedEarly = () => fail();
      const opened = () => {
        ws.off("error", failed);
        ws.off("close", closedEarly);
        resolve(new CdpClient(ws));
      };
      ws.once("error", failed);
      ws.once("close", closedEarly);
      ws.once("open", opened);
    });
  }

  /** Sends one command; resolves with its result, rejects on a CDP error or when the connection closes first. */
  send<T = unknown>(method: string, params?: object, sessionId?: string): Promise<T> {
    if (forbidden(method)) throw new Error(`${method} is never sent by the factory`);
    if (this.closed || this.ws.readyState !== WebSocket.OPEN)
      return Promise.reject(new CdpError(method, undefined, "connection closed"));
    const id = this.nextId++;
    const msg: { id: number; method: string; params?: object; sessionId?: string } = { id, method };
    if (params) msg.params = params;
    if (sessionId) msg.sessionId = sessionId;
    return new Promise<T>((resolve, reject) => {
      this.pending.set(id, { method, resolve: resolve as (v: unknown) => void, reject });
      this.ws.send(JSON.stringify(msg), { binary: false }, (err) => {
        if (!err) return;
        this.pending.delete(id);
        reject(new CdpError(method, undefined, "connection closed"));
      });
    });
  }

  /** Subscribes to an event (`Target.attachedToTarget`, say); the second argument is the session it came on. */
  on(event: string, fn: Listener): () => void {
    let set = this.listeners.get(event);
    if (!set) {
      set = new Set();
      this.listeners.set(event, set);
    }
    set.add(fn);
    return () => {
      set.delete(fn);
    };
  }

  /** Runs once when the connection ends, for any reason (`close()` included). */
  onClose(fn: () => void): () => void {
    if (this.closed) {
      queueMicrotask(fn);
      return () => {};
    }
    this.closeListeners.add(fn);
    return () => this.closeListeners.delete(fn);
  }

  /** Ends the connection now; pending sends reject. */
  close(): void {
    this.ws.terminate();
    this.ended();
  }

  private receive(text: string) {
    let msg: {
      id?: number;
      method?: string;
      params?: unknown;
      sessionId?: string;
      result?: unknown;
      error?: { code?: number; message?: string };
    };
    try {
      msg = JSON.parse(text);
    } catch {
      return;
    }
    if (typeof msg.id === "number") {
      const p = this.pending.get(msg.id);
      if (!p) return;
      this.pending.delete(msg.id);
      if (msg.error)
        p.reject(new CdpError(p.method, msg.error.code, msg.error.message ?? "CDP error"));
      else p.resolve(msg.result ?? {});
      return;
    }
    if (typeof msg.method !== "string") return;
    const set = this.listeners.get(msg.method);
    if (!set) return;
    for (const fn of [...set]) {
      try {
        fn(msg.params ?? {}, msg.sessionId);
      } catch {
        // One listener's bug never stops the others or the connection.
      }
    }
  }

  private ended() {
    if (this.closed) return;
    this.closed = true;
    for (const p of this.pending.values())
      p.reject(new CdpError(p.method, undefined, "connection closed"));
    this.pending.clear();
    const fns = [...this.closeListeners];
    this.closeListeners.clear();
    for (const fn of fns) {
      try {
        fn();
      } catch {
        // As for events.
      }
    }
  }
}
