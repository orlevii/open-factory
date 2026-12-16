// Web Push. A notification push must always end in a visible notification: iOS revokes subscriptions that don't
// show one. The one exception is a dismiss, which the server never sends to Apple's push service (see below).
import type { NotificationData, Payload } from "./types.ts";

export const ICON = "/icons/icon-192.png";
export const BADGE = "/icons/badge-96.png";
export const FALLBACK_TITLE = "Brownie";
export const FALLBACK_BODY = "New activity";

/** The plain notification shown when anything about a push goes wrong, so one is always shown. */
export const FALLBACK_OPTIONS: NotificationOptions = {
  body: FALLBACK_BODY,
  icon: ICON,
  badge: BADGE,
  data: { url: "/", key: "", newestId: "", itemIds: [] } satisfies NotificationData,
};

/**
 * Whether the path part (before `?` or `#`) has a dot segment (`.` or `..`, raw or percent-encoded), an encoded slash
 * or backslash, or a backslash (which a browser reads as a slash). Under a base (`/w/<host>`), a `..` would climb out
 * of it into another workspace's pages once the URL is resolved.
 */
function climbs(path: string): boolean {
  const pathname = path.split(/[?#]/, 1)[0] ?? "";
  if (/\\|%2f|%5c/i.test(pathname)) return true;
  return pathname.split("/").some((segment) => {
    const plain = segment.replace(/%2e/gi, ".");
    return plain === "." || plain === "..";
  });
}

// A same-origin path only: "//host", "/\\host" and "/<tab>/host" are read by browsers as another origin. And one
// that stays where it is put: no dot segment or encoded slash (see `climbs`).
/** The value when it is a same-origin path, else null. */
export const checkedPath = (value: unknown): string | null =>
  typeof value === "string" &&
  value.startsWith("/") &&
  !value.startsWith("//") &&
  !value.startsWith("/\\") &&
  !/[\t\n\r]/.test(value) &&
  !climbs(value)
    ? value
    : null;

/** The value when it is a same-origin path, else "/". */
export const sameOriginPath = (value: unknown): string => checkedPath(value) ?? "/";

const text = (value: unknown, fallback: string): string =>
  typeof value === "string" && value ? value : fallback;

/** The push's JSON payload when it is an object, else an empty one (no data, bad JSON, JSON null). */
export function readPayload(data: PushMessageData | null): Payload {
  let payload: unknown = null;
  try {
    payload = data ? data.json() : null;
  } catch {}
  return typeof payload === "object" && payload !== null ? (payload as Payload) : {};
}

/** The most an unread count can be (as the shell contract's `unread`). */
export const MAX_UNREAD = 1_000_000;

/** The payload's unread count, when it carries one: read leniently, as a whole number up to MAX_UNREAD. */
export function unreadCount(payload: Payload): number | null {
  const n = payload.unread;
  return typeof n === "number" && Number.isFinite(n) && n >= 0
    ? Math.min(MAX_UNREAD, Math.floor(n))
    : null;
}

/** The notification a payload shows: its title and team (for the environment's title), and the options. */
export function describe(payload: Payload): {
  title: string;
  team: string;
  options: NotificationOptions & { data: NotificationData };
} {
  const url = sameOriginPath(payload.url);
  const itemIds = Array.isArray(payload.itemIds)
    ? payload.itemIds.filter((id): id is string => typeof id === "string")
    : [];
  const options: NotificationOptions & { data: NotificationData } = {
    body: text(payload.body, FALLBACK_BODY),
    icon: ICON,
    badge: BADGE,
    data: { url, key: text(payload.key, ""), newestId: text(payload.newestId, ""), itemIds },
  };
  if (typeof payload.tag === "string" && payload.tag) options.tag = payload.tag;
  return { title: text(payload.title, FALLBACK_TITLE), team: text(payload.team, ""), options };
}

/** The `[tag, newestId]` pairs of a dismiss payload, or null when the push is not a dismiss. */
export function dismissal(payload: Payload): [string, string][] | null {
  if (payload.type !== "dismiss") return null;
  const tags: unknown[] = Array.isArray(payload.tags) ? payload.tags : [];
  return tags.filter(
    (t): t is [string, string] =>
      Array.isArray(t) && typeof t[0] === "string" && t[0] !== "" && typeof t[1] === "string",
  );
}

const newestIdOf = (n: Notification): string => {
  const data: unknown = n.data;
  if (typeof data !== "object" || data === null) return "";
  const id = (data as { newestId?: unknown }).newestId;
  return typeof id === "string" ? id : "";
};

const keyOf = (n: Notification): unknown => {
  const data: unknown = n.data;
  return typeof data === "object" && data !== null ? (data as { key?: unknown }).key : undefined;
};

// A burst read or resolved on another device: close its notification here, and show nothing. It closes only a
// notification that still shows what was read (its newest id), so one that grew since stays. Showing nothing is the
// point; Chrome tolerates it while another of ours is on screen, else spends a small silent-push budget, and past
// that shows its own "updated in the background" line (the server caps dismisses per device to keep that rare).
export async function dismiss(
  registration: ServiceWorkerRegistration,
  pairs: [string, string][],
): Promise<void> {
  const wanted = new Map(pairs);
  const shown = await registration.getNotifications();
  for (const n of shown) {
    if (!wanted.has(n.tag)) continue;
    const newestId = newestIdOf(n);
    if (!newestId || newestId === wanted.get(n.tag)) n.close();
  }
}

// A burst's notification replaces the ones it shows a newer state of: same key, an older tag (a chat whose first
// unread message moved). Only after the new one is shown, so a notification is always on screen.
export async function closeOlder(
  registration: ServiceWorkerRegistration,
  options: NotificationOptions & { data: NotificationData },
): Promise<void> {
  const key = options.data.key;
  if (!key || key === "test" || !options.tag) return;
  const shown = await registration.getNotifications();
  for (const n of shown) if (keyOf(n) === key && n.tag !== options.tag) n.close();
}
