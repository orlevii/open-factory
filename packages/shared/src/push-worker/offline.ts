// The offline cache: the one page (a server's own UI) or the app's build (the shell), and nothing else. Every other
// request goes straight to the network.
import type { OfflineConfig } from "./types.ts";

const PROXY_FAILURES = [502, 503, 504];

/** The page shown offline: the offline page, or the app's index. */
const offlineUrl = (offline: OfflineConfig): string =>
  offline.kind === "page" ? offline.url : offline.index;

export async function precache(scope: ServiceWorkerGlobalScope, offline: OfflineConfig) {
  const cache = await scope.caches.open(offline.cache);
  if (offline.kind === "page") await cache.add(offline.url);
  else await cache.addAll([...offline.assets, offline.index]);
}

export async function dropOtherCaches(scope: ServiceWorkerGlobalScope, offline: OfflineConfig) {
  const keys = await scope.caches.keys();
  await Promise.all(
    keys.filter((key) => key !== offline.cache).map((key) => scope.caches.delete(key)),
  );
}

// The cached page, or `fallback()` when it isn't there (a cleared cache): respondWith must never get undefined.
async function cachedOr(
  scope: ServiceWorkerGlobalScope,
  offline: OfflineConfig,
  url: string,
  fallback: () => Response,
): Promise<Response> {
  const cache = await scope.caches.open(offline.cache);
  return (await cache.match(url)) ?? fallback();
}

/** The cached asset a request asks for (the "app" kind only, same origin), else null: not intercepted. */
function cachedAsset(
  scope: ServiceWorkerGlobalScope,
  offline: OfflineConfig,
  request: Request,
): string | null {
  if (offline.kind !== "app") return null;
  const url = new URL(request.url);
  if (url.origin !== scope.location.origin) return null;
  return offline.assets.includes(url.pathname) ? url.pathname : null;
}

async function cachedAssetOrNetwork(
  scope: ServiceWorkerGlobalScope,
  offline: OfflineConfig,
  asset: string,
  request: Request,
): Promise<Response> {
  const cache = await scope.caches.open(offline.cache);
  return (await cache.match(asset)) ?? scope.fetch(request);
}

// Navigations, and for an app its own build files. Scripts, API calls and images are otherwise never intercepted.
export function onFetch(
  scope: ServiceWorkerGlobalScope,
  offline: OfflineConfig,
  event: FetchEvent,
): void {
  const { request } = event;
  if (request.mode !== "navigate") {
    const asset = cachedAsset(scope, offline, request);
    // A build file's name carries its hash, so the cached copy is the right one: cache first.
    if (asset) event.respondWith(cachedAssetOrNetwork(scope, offline, asset, request));
    return;
  }
  const page = offlineUrl(offline);
  event.respondWith(
    scope.fetch(request).then(
      (response) =>
        PROXY_FAILURES.includes(response.status)
          ? cachedOr(scope, offline, page, () => response)
          : response,
      () => cachedOr(scope, offline, page, () => Response.error()),
    ),
  );
}
