import { checkedPath, sameOriginPath } from "./notifications.ts";
import type { WorkerEnv } from "./types.ts";

/**
 * Where a click goes. The notification's path is checked first, and only a same-origin path gets the base prefixed
 * as a string (never a URL built from an origin). A refused or missing path goes to the environment's fallback as
 * given (it names a page of the app, not of this base), else to the base's root.
 */
export async function clickTarget(env: WorkerEnv, url: unknown): Promise<string> {
  const path = checkedPath(url);
  if (path !== null) return env.base + path;
  if (!env.fallbackUrl) return `${env.base}/`;
  try {
    return sameOriginPath(await env.fallbackUrl());
  } catch {
    return "/";
  }
}

/** Marks the items read through the environment's API. Never fails: a refusal (an expired token) is ignored. */
export function markRead(env: WorkerEnv, ids: string[]): Promise<unknown> {
  return Promise.all(
    ids.map((id) =>
      Promise.resolve()
        .then(() => env.api(`/api/inbox/${encodeURIComponent(id)}/read`, { method: "POST" }))
        .catch(() => {}),
    ),
  );
}

/** Routes an open window of this origin to the url (the page listens for "open"), else opens one. */
export async function focusOrOpen(scope: ServiceWorkerGlobalScope, url: string): Promise<unknown> {
  const windows = await scope.clients.matchAll({ type: "window", includeUncontrolled: true });
  const existing = windows.find((client) => client.url.startsWith(scope.location.origin));
  if (!existing) return scope.clients.openWindow(url);
  existing.postMessage({ type: "open", url });
  return existing.focus();
}

export function onNotificationClick(
  scope: ServiceWorkerGlobalScope,
  env: WorkerEnv,
  event: NotificationEvent,
): void {
  event.notification.close();
  const data: unknown = event.notification.data ?? {};
  const { url, itemIds } = (typeof data === "object" && data !== null ? data : {}) as {
    url?: unknown;
    itemIds?: unknown;
  };
  const ids = Array.isArray(itemIds)
    ? itemIds.filter((id): id is string => typeof id === "string")
    : [];
  event.waitUntil(
    Promise.all([markRead(env, ids), clickTarget(env, url).then((to) => focusOrOpen(scope, to))]),
  );
}
