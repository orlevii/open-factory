// The app's badge: the unread counts in the store (the workers' pushes and every count the page learns), summed over
// the workspaces that notify. The one way the badge is set (spec §8.5): by the worker after each push, by the page
// after each count it stores and after a mute, an unmute or a remove. No DOM globals.
import { openStore, type Store } from "../lib/store.ts";

/** The Badging API, where the browser has it (a window's or a worker's navigator). */
export type BadgeApi = {
  setAppBadge?(contents?: number): Promise<void>;
  clearAppBadge?(): Promise<void>;
};

/** The sum of unread over stored workspaces that aren't muted. */
export async function badgeCount(store: Store): Promise<number> {
  const [workspaces, unread] = await Promise.all([store.list(), store.unreadAll()]);
  return workspaces.filter((w) => !w.muted).reduce((sum, w) => sum + (unread[w.host] ?? 0), 0);
}

/**
 * Sets the badge to badgeCount (cleared at 0). With no store it opens one and closes it after. Never fails: a
 * browser without the API, or a refused call, leaves the badge as it was.
 */
export async function setBadgeFromStore(
  store?: Store,
  nav: BadgeApi = globalThis.navigator as BadgeApi,
): Promise<void> {
  if (!nav?.setAppBadge && !nav?.clearAppBadge) return;
  const own = store ? null : await openStore();
  try {
    const n = await badgeCount((store ?? own) as Store);
    if (n > 0) await nav.setAppBadge?.(n);
    else await nav.clearAppBadge?.();
  } catch {
  } finally {
    own?.close();
  }
}
