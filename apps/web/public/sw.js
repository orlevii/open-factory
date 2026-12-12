// Open Factory service worker. It caches the offline page and nothing else: every other request
// goes straight to the network. Plain ES2022, no imports, no build step.
const OFFLINE_CACHE = "bwn-offline-v1";
const OFFLINE_URL = "/offline.html";
const PROXY_FAILURES = [502, 503, 504];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(OFFLINE_CACHE)
      .then((cache) => cache.add(OFFLINE_URL))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    Promise.all([
      caches
        .keys()
        .then((keys) =>
          Promise.all(keys.filter((key) => key !== OFFLINE_CACHE).map((key) => caches.delete(key))),
        )
        .then(() => self.clients.claim()),
      reportDismissable(),
    ]),
  );
});

// Tells the server this worker handles a dismiss push, for this browser's subscription. Only a worker that does
// gets one (an older worker would show it as "New activity"). On activate, and whenever the app asks (after it
// subscribes, and on each load). Never fails.
function reportDismissable() {
  const manager = self.registration.pushManager;
  if (!manager) return Promise.resolve();
  return manager
    .getSubscription()
    .then((sub) =>
      sub
        ? fetch("/api/push/dismissable", {
            method: "POST",
            credentials: "same-origin",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ endpoint: sub.endpoint }),
          })
        : undefined,
    )
    .catch(() => {});
}

self.addEventListener("message", (event) => {
  if (event.data && event.data.type === "report-dismissable") event.waitUntil(reportDismissable());
});

// The cached page, or `fallback()` when it isn't there (a cleared cache): respondWith must never get undefined.
function offline(fallback) {
  return caches
    .open(OFFLINE_CACHE)
    .then((cache) => cache.match(OFFLINE_URL))
    .then((page) => page || fallback());
}

// Navigations only. Scripts, API calls and images are never intercepted.
self.addEventListener("fetch", (event) => {
  if (event.request.mode !== "navigate") return;
  event.respondWith(
    fetch(event.request).then(
      (response) => (PROXY_FAILURES.includes(response.status) ? offline(() => response) : response),
      () => offline(() => Response.error()),
    ),
  );
});

// Web Push. A notification push must always end in a visible notification: iOS revokes subscriptions that don't
// show one. The one exception is a dismiss, which the server never sends to Apple's push service (see below).
const ICON = "/icons/icon-192.png";
const BADGE = "/icons/badge-96.png";
const FALLBACK_TITLE = "Open Factory";
const FALLBACK_BODY = "New activity";

// A same-origin path only: "//host", "/\\host" and "/<tab>/host" are read by browsers as another origin.
const sameOriginPath = (value) =>
  typeof value === "string" &&
  value.startsWith("/") &&
  !value.startsWith("//") &&
  !value.startsWith("/\\") &&
  !/[\t\n\r]/.test(value)
    ? value
    : "/";

const text = (value, fallback) => (typeof value === "string" && value ? value : fallback);

function describe(event) {
  let payload = null;
  try {
    payload = event.data ? event.data.json() : null;
  } catch {}
  if (typeof payload !== "object" || payload === null) payload = {};
  const url = sameOriginPath(payload.url);
  const itemIds = Array.isArray(payload.itemIds)
    ? payload.itemIds.filter((id) => typeof id === "string")
    : [];
  const options = {
    body: text(payload.body, FALLBACK_BODY),
    icon: ICON,
    badge: BADGE,
    data: { url, key: text(payload.key, ""), newestId: text(payload.newestId, ""), itemIds },
  };
  if (typeof payload.tag === "string" && payload.tag) options.tag = payload.tag;
  return { title: text(payload.title, FALLBACK_TITLE), options };
}

// The `[tag, newestId]` pairs of a dismiss payload, or null when the push is not a dismiss.
function dismissal(event) {
  let payload = null;
  try {
    payload = event.data ? event.data.json() : null;
  } catch {}
  if (typeof payload !== "object" || payload === null || payload.type !== "dismiss") return null;
  const tags = Array.isArray(payload.tags) ? payload.tags : [];
  return tags.filter(
    (t) => Array.isArray(t) && typeof t[0] === "string" && t[0] && typeof t[1] === "string",
  );
}

// A burst read or resolved on another device: close its notification here, and show nothing. It closes only a
// notification that still shows what was read (its newest id), so one that grew since stays. Showing nothing is the
// point; Chrome tolerates it while another of ours is on screen, else spends a small silent-push budget, and past
// that shows its own "updated in the background" line (the server caps dismisses per device to keep that rare).
function dismiss(pairs) {
  const wanted = new Map(pairs.map(([tag, newestId]) => [tag, newestId]));
  return self.registration.getNotifications().then((shown) => {
    for (const n of shown) {
      if (!wanted.has(n.tag)) continue;
      const newestId = n.data && typeof n.data.newestId === "string" ? n.data.newestId : "";
      if (!newestId || newestId === wanted.get(n.tag)) n.close();
    }
  });
}

// A burst's notification replaces the ones it shows a newer state of: same key, an older tag (a chat whose first
// unread message moved). Only after the new one is shown, so a notification is always on screen.
function closeOlder(options) {
  const key = options.data.key;
  if (!key || key === "test" || !options.tag) return Promise.resolve();
  return self.registration.getNotifications().then((shown) => {
    for (const n of shown) if (n.data && n.data.key === key && n.tag !== options.tag) n.close();
  });
}

self.addEventListener("push", (event) => {
  const pairs = dismissal(event);
  if (pairs) {
    event.waitUntil(dismiss(pairs).catch(() => {}));
    return;
  }
  const fallback = () =>
    self.registration.showNotification(FALLBACK_TITLE, {
      body: FALLBACK_BODY,
      icon: ICON,
      badge: BADGE,
      data: { url: "/", key: "", itemIds: [] },
    });
  let shown;
  try {
    const { title, options } = describe(event);
    shown = Promise.resolve(self.registration.showNotification(title, options)).then(
      () => closeOlder(options).catch(() => {}),
      fallback,
    );
  } catch {
    shown = fallback();
  }
  event.waitUntil(shown);
});

function markRead(ids) {
  return Promise.all(
    ids.map((id) =>
      fetch(`/api/inbox/${encodeURIComponent(id)}/read`, {
        method: "POST",
        credentials: "same-origin",
      }).catch(() => {}),
    ),
  );
}

function focusOrOpen(url) {
  return self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((windows) => {
    const existing = windows.find((client) => client.url.startsWith(self.location.origin));
    if (!existing) return self.clients.openWindow(url);
    existing.postMessage({ type: "open", url });
    return existing.focus();
  });
}

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const data = event.notification.data ?? {};
  const url = sameOriginPath(data.url);
  const ids = Array.isArray(data.itemIds) ? data.itemIds : [];
  event.waitUntil(Promise.all([markRead(ids), focusOrOpen(url)]));
});
