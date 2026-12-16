/**
 * Unread counts for the workspaces without a live frame, the app badge and the document title (design §7.1).
 *
 * A live frame reports its own unread through the bus and is never polled. Every other signed-in workspace is asked
 * `GET /api/shell/unread` every minute while the shell is visible, and at once on `focus` and `online`. A frame that
 * unloads (LRU) keeps its last count until the next poll.
 */
import { useEffect, useRef } from "react";
import { findWorkspace, useWorkspaces } from "~/workspaces/provider.tsx";
import { fetchUnread } from "./api.ts";
import type { Workspace } from "./store.ts";

export const UNREAD_POLL_MS = 60_000;
/** `focus` and `online` poll only when the last poll began at least this long ago (focus fires on every window switch). */
export const UNREAD_MIN_GAP_MS = 15_000;

export type UnreadResult = { count: number } | { signedOut: true };

/**
 * Asks each workspace that has a token and no live frame for its unread count, all at once. A workspace whose call
 * failed (other than a 401) is left out of the result: it keeps the count it had.
 */
export async function pollUnread(deps: {
  workspaces: readonly Workspace[];
  live: ReadonlySet<string>;
  fetchImpl: typeof fetch;
}): Promise<Record<string, UnreadResult>> {
  const asked = deps.workspaces.filter(
    (w): w is Workspace & { token: string } => w.token !== null && !deps.live.has(w.host),
  );
  const answers = await Promise.all(
    asked.map(async (w) => [w.host, await fetchUnread(w.origin, w.token, deps.fetchImpl)] as const),
  );
  const results: Record<string, UnreadResult> = {};
  for (const [host, answer] of answers) if (answer !== null) results[host] = answer;
  return results;
}

/** The app badge: the unread of every stored workspace that isn't muted. */
export function badgeOf(
  workspaces: readonly Pick<Workspace, "host" | "muted">[],
  unread: Readonly<Record<string, number>>,
): number {
  let sum = 0;
  for (const w of workspaces) if (!w.muted) sum += unread[w.host] ?? 0;
  return sum;
}

/** "(3) Inbox · mindmount": the badge, then the on-screen frame's title or its workspace's name, or "Brownie". */
export function titleOf(badge: number, onScreen: string | null): string {
  return (badge > 0 ? `(${badge}) ` : "") + (onScreen || "Brownie");
}

type Badging = {
  setAppBadge?: (contents?: number) => Promise<void>;
  clearAppBadge?: () => Promise<void>;
};

function applyBadge(n: number) {
  const nav = navigator as Navigator & Badging;
  try {
    const done = n > 0 ? nav.setAppBadge?.(n) : nav.clearAppBadge?.();
    // Refused (not installed, no permission): the rail still shows the counts.
    done?.catch(() => {});
  } catch {
    // An engine that throws instead of rejecting.
  }
}

/** Sets the app badge and the document title from the workspaces' unread counts (mounted once, in the layout). */
export function useBadgeAndTitle() {
  const { state } = useWorkspaces();
  const badge = badgeOf(state.workspaces, state.unread);
  const ws = state.current === null ? undefined : findWorkspace(state, state.current);
  const title = titleOf(badge, ws ? state.titles[ws.host] || ws.name : null);
  useEffect(() => applyBadge(badge), [badge]);
  useEffect(() => {
    document.title = title;
  }, [title]);
}

/**
 * Polls the unread of the workspaces without a live frame (mounted once, in the layout): at once, then every
 * minute while the shell is visible, on `focus` and `online` (at most once per 15 s) and when it turns visible. One poll at a time; none while hidden.
 */
export function useUnreadPolling() {
  const { state, actions, meta } = useWorkspaces();
  const latest = useRef({ state, actions, meta });
  useEffect(() => {
    latest.current = { state, actions, meta };
  });
  useEffect(() => {
    let stopped = false;
    let running = false;
    let lastStart = Number.NEGATIVE_INFINITY;
    let timer: ReturnType<typeof setInterval> | undefined;
    const visible = () => document.visibilityState === "visible";
    const poll = async () => {
      if (stopped || running || !visible()) return;
      running = true;
      lastStart = Date.now();
      try {
        const { state, meta } = latest.current;
        const workspaces = state.workspaces;
        const results = await pollUnread({
          workspaces,
          live: new Set(state.live),
          fetchImpl: meta.fetch,
        });
        if (stopped) return;
        for (const [host, result] of Object.entries(results)) {
          if ("count" in result) {
            latest.current.actions.setPolledUnread(host, result.count);
            continue;
          }
          // Signed out with the token this poll sent: a token saved since then is left alone.
          const token = workspaces.find((w) => w.host === host)?.token;
          if (token) void latest.current.actions.markSignedOut(host, token);
        }
      } finally {
        running = false;
      }
    };
    const start = () => {
      clearInterval(timer);
      timer = setInterval(() => void poll(), UNREAD_POLL_MS);
    };
    const onVisibility = () => {
      if (visible()) {
        void poll();
        start();
      } else {
        clearInterval(timer);
        timer = undefined;
      }
    };
    const onEvent = () => {
      if (Date.now() - lastStart >= UNREAD_MIN_GAP_MS) void poll();
    };
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("focus", onEvent);
    window.addEventListener("online", onEvent);
    if (visible()) {
      void poll();
      start();
    }
    return () => {
      stopped = true;
      clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("focus", onEvent);
      window.removeEventListener("online", onEvent);
    };
  }, []);
}
