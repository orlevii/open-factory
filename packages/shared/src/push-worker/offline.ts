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

/**
 * The cached response for `url`: from this worker's own cache, else (an app with a `family`) from another build's
 * cache of the same app, which is there when a newer build's worker dropped this one's.
 */
async function cached(
  scope: ServiceWorkerGlobalScope,
  offline: OfflineConfig,
  url: string,
): Promise<Response | undefined> {
  const own = await (await scope.caches.open(offline.cache)).match(url);
  if (own || offline.kind !== "app" || !offline.family) return own;
  for (const name of await scope.caches.keys()) {
    if (name === offline.cache || !name.startsWith(offline.family)) continue;
    const hit = await (await scope.caches.open(name)).match(url);
    if (hit) return hit;
  }
  return undefined;
}

// The cached page, or `fallback()` when it isn't there (a cleared cache): respondWith must never get undefined.
async function cachedOr(
  scope: ServiceWorkerGlobalScope,
  offline: OfflineConfig,
  url: string,
  fallback: () => Response,
): Promise<Response> {
  return (await cached(scope, offline, url)) ?? fallback();
}

/** The build's folders (`/assets/`, …): where another build's files are, by the same rule as this build's. */
function buildFolders(assets: readonly string[]): string[] {
  const folders = new Set<string>();
  for (const asset of assets) {
    const i = asset.lastIndexOf("/");
    if (i > 0) folders.add(asset.slice(0, i + 1));
  }
  return [...folders];
}

/**
 * The cached asset a request asks for (the "app" kind only, same origin), else null: not intercepted. With a
 * `family`, a file under one of the build's folders counts too (another build's file, served from its cache).
 */
function cachedAsset(
  scope: ServiceWorkerGlobalScope,
  offline: OfflineConfig,
  request: Request,
): string | null {
  if (offline.kind !== "app") return null;
  const url = new URL(request.url);
  if (url.origin !== scope.location.origin) return null;
  if (offline.assets.includes(url.pathname)) return url.pathname;
  if (offline.family && buildFolders(offline.assets).some((f) => url.pathname.startsWith(f)))
    return url.pathname;
  return null;
}

async function cachedAssetOrNetwork(
  scope: ServiceWorkerGlobalScope,
  offline: OfflineConfig,
  asset: string,
  request: Request,
): Promise<Response> {
  return (await cached(scope, offline, asset)) ?? scope.fetch(request);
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
