/**
 * Embedded mode: this server's UI framed by an allowed Brownie app (the shell). The one owner of the state, the
 * message bus and its checks (spec §5.4, §7.1, §7.3); components read it through the hooks and never touch
 * `postMessage` themselves.
 *
 * A framed load with a valid `embed` is a candidate; it posts `ready` only when the server allows that origin and
 * the version is in range, and it is embedded only from the first valid `shell-state`. Until then (and forever when
 * framed by anything else) the UI behaves exactly as in its own tab.
 */
import {
  envelopeOf,
  type FrameToShell,
  parseEnvelope,
  type ShellDiscovery,
  type ShellToFrame,
  shellToFrameSchema,
} from "@brownie/shared";
import { useEffect, useRef, useSyncExternalStore } from "react";
import { frameToken, setFrameEmbedded, setFrameToken } from "./auth-transport";
import { clearSignedUrls } from "./signed-url";

/** sessionStorage key for the candidate (`{ shellOrigin, v }`), so an in-frame reload stays embedded. */
export const EMBED_STORAGE_KEY = "bwn-embed";

export interface EmbedCandidate {
  shellOrigin: string;
  v: number;
}

type ShellStateMessage = Extract<ShellToFrame, { type: "shell-state" }>;
export type ShellState = Omit<ShellStateMessage, "type">;
type ShellMessage<T extends ShellToFrame["type"]> = Extract<ShellToFrame, { type: T }>;

export interface EmbeddedController {
  readonly shellOrigin: string;
  readonly v: number;
  /** Posts to the parent with `targetOrigin` = the shell origin, never `"*"`. Stable for the controller's life. */
  send(msg: FrameToShell): void;
  /** Handles one shell→frame message type; returns the unsubscribe. */
  on<T extends ShellToFrame["type"]>(type: T, handler: (msg: ShellMessage<T>) => void): () => void;
  /** Null until the first valid `shell-state`. */
  state(): ShellState | null;
  /** Called when the state changes. */
  subscribe(fn: () => void): () => void;
  /** Stops listening (giving up embedded mode). */
  stop(): void;
}

/** The exact origin `raw` names (`https:` or `http:`), or null when it is anything more or less than an origin. */
function exactOrigin(raw: string): string | null {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") return null;
  return url.origin === raw ? raw : null;
}

function parseCandidate(shellOrigin: unknown, v: unknown): EmbedCandidate | null {
  if (typeof shellOrigin !== "string" || exactOrigin(shellOrigin) === null) return null;
  if (typeof v === "string") {
    if (!/^\d{1,6}$/.test(v)) return null;
    return { shellOrigin, v: Number(v) };
  }
  return typeof v === "number" && Number.isInteger(v) ? { shellOrigin, v } : null;
}

/**
 * The one allowed-shell check, for the frame and the sign-in popup alike: the origin is one of the server's client
 * origins (discovery's `apps.origins`) and the version is within the server's contract range.
 */
function isAllowedShell(c: EmbedCandidate, discovery: ShellDiscovery): boolean {
  return (
    exactOrigin(c.shellOrigin) !== null &&
    discovery.apps.origins.includes(c.shellOrigin) &&
    Number.isInteger(c.v) &&
    c.v >= discovery.contract.min &&
    c.v <= discovery.contract.version
  );
}

/** `window.sessionStorage`, or null where reading it throws (the legacy third-party-cookie block in a frame). */
export function sessionStorageOrNull(): Storage | null {
  try {
    return window.sessionStorage;
  } catch {
    return null;
  }
}

/**
 * The embed candidate of this load, or null. `framed` is `window.parent !== window`. `embed` and `v` come from the
 * URL first (and are stored, so an in-frame reload keeps them), else from `storage`. Where the browser has
 * `ancestorOrigins`, the parent's must equal `embed`; the literal "null" (Firefox under the frame's
 * `referrerpolicy="no-referrer"`) is unknown, as if there were none. Whether the server allows it is
 * `startEmbedded`'s check.
 */
export function readEmbedCandidate(
  loc: Pick<Location, "search">,
  storage: Storage | null,
  framed: boolean,
  ancestorOrigins?: DOMStringList,
): EmbedCandidate | null {
  if (!framed) return null;
  const params = new URLSearchParams(loc.search);
  let c: EmbedCandidate | null;
  if (params.has("embed")) {
    c = parseCandidate(params.get("embed"), params.get("v"));
    if (c) {
      try {
        storage?.setItem(EMBED_STORAGE_KEY, JSON.stringify(c));
      } catch {
        // Blocked storage: a reload falls back to the URL's embed, which the shell always sets.
      }
    }
  } else {
    c = null;
    try {
      const raw = storage?.getItem(EMBED_STORAGE_KEY);
      const stored: unknown = raw ? JSON.parse(raw) : null;
      if (typeof stored === "object" && stored !== null) {
        const { shellOrigin, v } = stored as Record<string, unknown>;
        c = parseCandidate(shellOrigin, typeof v === "number" ? v : null);
      }
    } catch {
      // Blocked storage or a broken value: not a candidate.
    }
  }
  if (!c) return null;
  const parent = ancestorOrigins?.[0];
  if (parent !== undefined && parent !== "null" && parent !== c.shellOrigin) return null;
  return c;
}

/**
 * Starts the bus for an allowed candidate: posts `ready` to the parent at exactly the shell origin, then listens.
 * Null (nothing posted) when the server doesn't allow the origin, the version is out of range, or `win` isn't framed.
 */
export function startEmbedded(
  c: EmbedCandidate,
  discovery: ShellDiscovery,
  win: Window,
): EmbeddedController | null {
  if (win.parent === win || !isAllowedShell(c, discovery)) return null;
  const { shellOrigin, v } = c;
  const parent = win.parent;
  let state: ShellState | null = null;
  const listeners = new Set<() => void>();
  const handlers = new Map<ShellToFrame["type"], Set<(msg: ShellToFrame) => void>>();

  const send = (msg: FrameToShell) => parent.postMessage(envelopeOf(v, msg), shellOrigin);

  const onMessage = (event: Event) => {
    const e = event as MessageEvent;
    if (e.origin !== shellOrigin || e.source !== parent) return;
    const msg = parseEnvelope(e.data, shellToFrameSchema, v);
    if (!msg) return;
    if (msg.type === "shell-state") {
      const { type: _, ...next } = msg;
      state = next;
      for (const l of listeners) l();
    } else if (msg.type === "token") {
      // The frame's requests carry it from now on (lib/auth-transport.ts).
      // A different token is a different session: links minted for the last one are never reused.
      if (msg.token !== frameToken()) clearSignedUrls();
      setFrameToken(msg.token);
    }
    for (const h of handlers.get(msg.type) ?? []) h(msg);
  };

  win.addEventListener("message", onMessage);
  send({
    type: "ready",
    contract: { version: discovery.contract.version, min: discovery.contract.min },
  });

  return {
    shellOrigin,
    v,
    send,
    on(type, handler) {
      const set = handlers.get(type) ?? new Set();
      handlers.set(type, set);
      const h = handler as (msg: ShellToFrame) => void;
      set.add(h);
      return () => set.delete(h);
    },
    state: () => state,
    subscribe(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    stop() {
      win.removeEventListener("message", onMessage);
    },
  };
}

/**
 * The first `shell-state`, or null when none arrives within `timeoutMs` (the candidate then boots as in its own
 * tab). The shell sends `token` before `shell-state`, so any token is held once this resolves with a state.
 */
export function waitForShellState(
  controller: EmbeddedController,
  timeoutMs: number,
): Promise<ShellState | null> {
  const now = controller.state();
  if (now) return Promise.resolve(now);
  return new Promise((resolve) => {
    const finish = (s: ShellState | null) => {
      clearTimeout(timer);
      off();
      resolve(s);
    };
    const off = controller.subscribe(() => {
      const s = controller.state();
      if (s) finish(s);
    });
    const timer = setTimeout(() => finish(null), timeoutMs);
  });
}

/**
 * A sign-in popup's handoff (spec §7.3): posts `signed-in {token}` to its opener at exactly `embed`'s origin, and
 * only when `embed` passes the frame's own allowed-shell check. The popup URL's `embed` is attacker-controlled, so
 * anything else posts nothing and the page stays a normal sign-in page. Returns whether it posted.
 */
export function postTokenToOpener(
  token: string,
  embed: EmbedCandidate | null,
  discovery: ShellDiscovery,
  opener: Window | null = window.opener,
): boolean {
  if (!embed || !opener || !isAllowedShell(embed, discovery)) return false;
  opener.postMessage(envelopeOf(embed.v, { type: "signed-in", token }), embed.shellOrigin);
  return true;
}

// ---- The module's controller ----

let current: EmbeddedController | null = null;
let offCurrent: (() => void) | null = null;
const moduleListeners = new Set<() => void>();

function notifyModule() {
  // Embedded from the first valid `shell-state`: from then on the frame's requests use the bearer, never the cookie.
  setFrameEmbedded(current?.state() ? current.shellOrigin : null);
  for (const l of moduleListeners) l();
}

/** Sets the controller the hooks and reads below follow (Task 12's boot; tests). Null = not embedded. */
export function setEmbeddedController(c: EmbeddedController | null): void {
  offCurrent?.();
  current = c;
  offCurrent = c ? c.subscribe(notifyModule) : null;
  notifyModule();
}

/** The shell's state, or null when not embedded. */
export function embeddedState(): ShellState | null {
  return current?.state() ?? null;
}

export function subscribeEmbedded(fn: () => void): () => void {
  moduleListeners.add(fn);
  return () => moduleListeners.delete(fn);
}

const serverSnapshot = () => null;

/** The shell's state; null means not embedded, and the UI behaves exactly as in its own tab. */
export function useEmbedded(): ShellState | null {
  return useSyncExternalStore(subscribeEmbedded, embeddedState, serverSnapshot);
}

function embeddedSend(): EmbeddedController["send"] | null {
  return current?.state() ? current.send : null;
}

/** Sends to the shell, or null when not embedded. */
export function useEmbeddedSend(): ((msg: FrameToShell) => void) | null {
  return useSyncExternalStore(subscribeEmbedded, embeddedSend, serverSnapshot);
}

const embeddedController = () => (current?.state() ? current : null);

/** Handles one shell→frame message type while embedded (its checks are the controller's). */
export function useShellMessage<T extends ShellToFrame["type"]>(
  type: T,
  handler: (msg: ShellMessage<T>) => void,
): void {
  const controller = useSyncExternalStore(subscribeEmbedded, embeddedController, serverSnapshot);
  const latest = useRef(handler);
  useEffect(() => {
    latest.current = handler;
  });
  useEffect(
    () => controller?.on(type, (msg: ShellMessage<T>) => latest.current(msg)),
    [controller, type],
  );
}

// ---- Boot and the session handoff (spec §5.4, §7.1, §7.3) ----

/** How long a candidate waits for the shell's first `shell-state` before booting as in its own tab. */
export const SHELL_STATE_TIMEOUT_MS = 3000;

let booted: Promise<void> = Promise.resolve();
let sessionCheckReported = false;

/**
 * Boots embedded mode for this load (main.tsx, before render; the app renders without waiting). A candidate fetches
 * discovery, starts the bus, and holds the first session check (`sessionCheckReady`) until the first `shell-state`,
 * so a `token` the shell sent first is used and no signed-out page flashes. With no `shell-state` within 3 s, or a
 * candidate the server doesn't allow, it gives up embedded mode and the app boots as in its own tab.
 */
export function bootEmbedded(
  fetchDiscovery: () => Promise<ShellDiscovery>,
  win: Window = window,
): Promise<void> {
  setEmbeddedController(null);
  sessionCheckReported = false;
  const c = readEmbedCandidate(
    win.location,
    sessionStorageOrNull(),
    win.parent !== win,
    win.location.ancestorOrigins,
  );
  booted = c ? bootCandidate(c, fetchDiscovery, win) : Promise.resolve();
  return booted;
}

async function bootCandidate(
  c: EmbedCandidate,
  fetchDiscovery: () => Promise<ShellDiscovery>,
  win: Window,
): Promise<void> {
  const deadline = Date.now() + SHELL_STATE_TIMEOUT_MS;
  const discovery = await within(fetchDiscovery(), SHELL_STATE_TIMEOUT_MS);
  const controller = discovery && startEmbedded(c, discovery, win);
  if (!controller) return;
  setEmbeddedController(controller);
  if (await waitForShellState(controller, Math.max(0, deadline - Date.now()))) return;
  controller.stop();
  setEmbeddedController(null);
}

/** `p`'s value, or null when it fails or takes longer than `ms`. */
function within<T>(p: Promise<T>, ms: number): Promise<T | null> {
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(null), ms);
    p.then(
      (v) => {
        clearTimeout(timer);
        resolve(v);
      },
      () => {
        clearTimeout(timer);
        resolve(null);
      },
    );
  });
}

/** Resolves when the first session check may run: at once outside a candidate, else when the boot settles. */
export function sessionCheckReady(): Promise<void> {
  return booted;
}

/**
 * The first session check's outcome, told to the shell once per boot when embedded: `signed-in` with the token the
 * frame holds, or `signed-out` (dropping a token the server refused). Embedded, the check went with the bearer and no
 * cookie, so a signed-in check always had a token.
 */
export function reportSessionCheck(signedIn: boolean): void {
  if (sessionCheckReported) return;
  sessionCheckReported = true;
  const c = embeddedController();
  if (!c) return;
  const token = frameToken();
  if (signedIn && token) {
    c.send({ type: "signed-in", token });
    return;
  }
  setFrameToken(null);
  clearSignedUrls();
  c.send({ type: "signed-out" });
}

/**
 * better-auth fetch options for sign-in and sign-up: when embedded, the new session's token (the bearer plugin's
 * `set-auth-token`) is held for the frame's requests and handed to the shell (`signed-in`).
 */
export const handOffSignIn = {
  onSuccess(ctx: { response: Response }): void {
    // A new session: links minted for the one before are never reused.
    clearSignedUrls();
    const token = ctx.response.headers.get("set-auth-token");
    const c = embeddedController();
    if (!token || !c) return;
    setFrameToken(token);
    c.send({ type: "signed-in", token });
  },
};

/** After a sign-out's server call: the frame drops its token and, when embedded, tells the shell. */
export function reportSignedOut(): void {
  setFrameToken(null);
  clearSignedUrls();
  embeddedController()?.send({ type: "signed-out" });
}

function keepParam(part: string): boolean {
  const key = part.split("=", 1)[0] ?? "";
  let name = key;
  try {
    name = decodeURIComponent(key.replace(/\+/g, " "));
  } catch {
    // Not percent-encoded validly: compared as written.
  }
  return name !== "embed" && name !== "v";
}

/** A path (or URL) without the `embed` and `v` parameters; everything else is kept as written. */
export function stripEmbedParams(url: string): string {
  const hashAt = url.indexOf("#");
  const beforeHash = hashAt < 0 ? url : url.slice(0, hashAt);
  const hash = hashAt < 0 ? "" : url.slice(hashAt);
  const q = beforeHash.indexOf("?");
  if (q < 0) return url;
  const kept = beforeHash
    .slice(q + 1)
    .split("&")
    .filter(keepParam);
  return `${beforeHash.slice(0, q)}${kept.length > 0 ? `?${kept.join("&")}` : ""}${hash}`;
}

/** The contract's cap on a reported path. */
const MAX_PATH = 2048;

/**
 * The path a frame reports in `route` for `href`: without the embed parameters, cut to the pathname when the whole
 * would pass the contract's cap, and null (nothing to report) when even the pathname would.
 */
export function routePathOf(href: string): string | null {
  const path = stripEmbedParams(href);
  if (path.length <= MAX_PATH) return path;
  const pathname = path.split(/[?#]/, 1)[0] ?? "";
  return pathname.length <= MAX_PATH ? pathname : null;
}
