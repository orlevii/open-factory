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

function offline() {
  return caches.open(OFFLINE_CACHE).then((cache) => cache.match(OFFLINE_URL));
}

// Navigations only. Scripts, API calls and images are never intercepted.
self.addEventListener("fetch", (event) => {
  if (event.request.mode !== "navigate") return;
  event.respondWith(
    fetch(event.request).then(
      (response) => (PROXY_FAILURES.includes(response.status) ? offline() : response),
      offline,
    ),
  );
});
