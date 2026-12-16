/**
 * A workspace's session as the shell sees it (spec §4.5, §5.4, §7.3): what the shell does with each message a
 * frame's bus accepted. The bus has already checked the origin, the window and the version, so a message here is
 * that workspace's, but its values are still untrusted: strings are capped, counts clamped, paths left to the frame
 * URL builder.
 *
 * The shell's record is the source of truth for the token: the frame gets it on `ready` (before the first
 * shell-state, so the frame never paints signed out), reports back after its own session check, and a `signed-out`
 * drops it, so a later `ready` gets only shell-state.
 */
import { type FrameToShell, shellToFrameSchema } from "@brownie/shared";
import { negotiate } from "~/lib/contract.ts";
import type { DiscoveryResult } from "~/lib/discovery.ts";
import { frameUrl } from "~/lib/frame-url.ts";
import type { Workspace } from "~/lib/store.ts";
import type { WorkspaceStatus } from "~/workspaces/provider.tsx";
import type { FrameBus } from "./bus.ts";
import type { ShellStateMessage } from "./shell-state.ts";

const MAX_TITLE = 200;
const MAX_COUNT = 1_000_000;
const SIGN_OUT_TIMEOUT_MS = 10_000;

/** What the provider gives the session for one workspace. Every function acts on that workspace only. */
export type SessionIO = {
  /** That workspace's frame. */
  bus: FrameBus;
  /**
   * Stores the token (null drops it) in the workspace's record; the next message sees the change. For a pending add,
   * a token is what stores the workspace for the first time.
   */
  saveToken(token: string | null): Promise<void>;
  setStatus(status: WorkspaceStatus): void;
  /** The shell-state to post to this frame now (the provider remembers it as the last one the frame got). */
  shellState(): ShellStateMessage;
  setTitle(title: string): void;
  setUnread(count: number): void;
  /** A `route` path, mirrored into the shell's URL (replace only) through the frame URL builder. */
  mirrorRoute(path: string): void;
  /** An `open-popup` path, opened through the frame URL builder (same origin only). */
  openPopup(path: string): void;
  /** Opens the phone switcher. The provider drops it unless this workspace is on screen and the viewport is a phone. */
  openSwitcher(): void;
  /**
   * A forwarded ⌘/Ctrl+digit ("1" to "9"). The provider drops it unless this workspace is on screen and the shell
   * owns the shortcuts (installed), and maps it through `workspaceForKey`: the only thing it can do is switch to the
   * nth workspace.
   */
  switchKey(digit: string): void;
};

const clampCount = (n: number) =>
  Number.isFinite(n) ? Math.min(MAX_COUNT, Math.max(0, Math.floor(n))) : 0;

/** The `token` message for a stored token, or null when the contract can't carry it. */
function tokenMessage(token: string | null) {
  if (token === null) return null;
  const msg = { type: "token" as const, token };
  return shellToFrameSchema.safeParse(msg).success ? msg : null;
}

/** `ws` is the workspace's record as the shell holds it right now. */
export async function onFrameMessage(ws: Workspace, m: FrameToShell, io: SessionIO): Promise<void> {
  switch (m.type) {
    case "ready": {
      // Boot order (spec §5.4): the token first, then shell-state. Messages from one window arrive in order, so the
      // frame knows it has every token once shell-state arrives. The status stays as it is (loading) until the frame
      // reports its session check.
      const token = tokenMessage(ws.token);
      if (token !== null) io.bus.post(token);
      io.bus.post(io.shellState());
      return;
    }
    case "signed-in":
      // Also sent after every boot whose session check passed (idempotent): only a new token is written.
      io.setStatus("ready");
      if (m.token !== ws.token) await io.saveToken(m.token);
      return;
    case "signed-out":
      // Signed out in the frame, or the token expired: the shell never sends it again.
      io.setStatus("signed-out");
      if (ws.token !== null) await io.saveToken(null);
      return;
    case "title":
      io.setTitle(m.title.slice(0, MAX_TITLE));
      return;
    case "unread":
      io.setUnread(clampCount(m.count));
      return;
    case "route":
      io.mirrorRoute(m.path);
      return;
    case "open-popup":
      io.openPopup(m.path);
      return;
    case "open-switcher":
      io.openSwitcher();
      return;
    case "open-notifications":
      // Ignored until PR4, which adds the shell's Notifications sheet and opens it here (for the workspace on
      // screen only, like open-switcher).
      return;
    case "key":
      // Only the digit is read: a frame can't name a host, a path or modifiers. Checked again here, though the
      // schema already allows only "1" to "9".
      if (typeof m.key === "string" && /^[1-9]$/.test(m.key)) io.switchKey(m.key);
      return;
  }
}

/**
 * The URL a sign-in popup opens: the frame URL (same origin only, with `embed` and `v`, which the popup page checks
 * before it posts its token, spec §7.3) plus `popup=1`. Throws `FrameUrlError` for a path off the origin.
 */
export function popupUrl(
  origin: string,
  path: string,
  embed: { shellOrigin: string; v: number },
): URL {
  const url = frameUrl(origin, path, embed);
  // Any `popup` the path carried is dropped (kept as written otherwise), so the server sees only ours.
  const kept = url.search
    .slice(1)
    .split("&")
    .filter((part) => part !== "" && part.split("=", 1)[0] !== "popup");
  url.search = `?${[...kept, "popup=1"].join("&")}`;
  return url;
}

/**
 * Opens the sign-in popup (spec §7.3) with no way back to the shell: `about:blank` first, its `opener` nulled, and
 * only then the validated URL. With an opener the popup could navigate the shell to a look-alike (cross-origin
 * opener navigation is allowed), escaping the frame's sandbox. The shell keeps the handle only to see the window
 * close. Null: the browser blocked it.
 */
export function openSignInWindow(url: URL): Window | null {
  const w = window.open("about:blank", "_blank", "popup,width=480,height=680");
  if (w === null) return null;
  w.opener = null;
  w.location.href = url.href;
  return w;
}

/**
 * Ends the workspace's session on its server (spec §4.5): the bearer, never cookies. A failure is swallowed: the
 * shell forgets the token either way, and the session ends on its own when it expires.
 */
export async function signOutRemote(
  origin: string,
  token: string,
  fetchImpl: typeof fetch = (...args) => fetch(...args),
): Promise<void> {
  try {
    await fetchImpl(`${origin}/api/auth/sign-out`, {
      method: "POST",
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      body: "{}",
      credentials: "omit",
      // The bearer is for this origin only: a redirect is a failure, never followed.
      redirect: "error",
      referrerPolicy: "no-referrer",
      signal: AbortSignal.timeout(SIGN_OUT_TIMEOUT_MS),
    });
  } catch {
    // Offline, a timeout, or the server is gone.
  }
}

/**
 * What a fresh discovery says about a workspace the shell already has: `loading` means it may load (again); the
 * rest are the design's states (§6). A server that no longer answers as Brownie reads as unreachable: the design has
 * no other state for it, and its own tab is one click away.
 */
export function discoveryStatus(found: DiscoveryResult): WorkspaceStatus {
  if (found.kind !== "ok") return "unreachable";
  if (!found.info.allowed) return "not-allowed";
  const n = negotiate(found.info.contract);
  return n.kind === "ok" ? "loading" : n.kind;
}
