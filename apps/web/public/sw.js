// Open Factory service worker. It caches the offline page and nothing else: every other request
// goes straight to the network. Plain ES2022, no imports, no build step.
const OFFLINE_CACHE = "of-offline-v1";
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
    caches
      .keys()
      .then((keys) =>
        Promise.all(keys.filter((key) => key !== OFFLINE_CACHE).map((key) => caches.delete(key))),
      )
      .then(() => self.clients.claim()),
  );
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

// Web Push. A push must always end in a visible notification: iOS revokes subscriptions that don't show one.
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
    data: { url, key: text(payload.key, ""), itemIds },
  };
  if (typeof payload.tag === "string" && payload.tag) options.tag = payload.tag;
  return { title: text(payload.title, FALLBACK_TITLE), options };
}

self.addEventListener("push", (event) => {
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
    shown = Promise.resolve(self.registration.showNotification(title, options)).catch(fallback);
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
