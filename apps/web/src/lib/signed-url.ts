import { MAX_LINKS_PER_BATCH, mintLinksResponseSchema } from "@brownie/shared";
import { useMemo, useSyncExternalStore } from "react";
import { apiFetch } from "./api-fetch";

/**
 * Signed links for every URL the browser loads by itself (`<img>`, downloads, sockets; spec §4.6): the session
 * cookie is third-party inside the shell's frame, so these carry the session in a short-lived signed query
 * instead. One code path in every mode.
 *
 * Paths asked for in the same tick go to `POST /api/links` together (at most 100 per request), a link is reused
 * until 10 s before it expires, and a path already being minted isn't asked for twice. A failed mint is never
 * cached: the next ask tries again.
 */

/** The life asked for each link. Expiry is reckoned on this window's clock from when the request was sent, never
 *  by comparing the server's `expiresAt` with this clock (a skewed clock would re-mint in a loop or hold dead links). */
export const LINK_TTL_S = 60;
/** A cached link is replaced this long before it expires, so a link handed out always has time left to load. */
export const REFRESH_BEFORE_MS = 10_000;
/** After a failed refresh of a link someone is showing, how long until it tries again. */
const RETRY_MS = 5_000;

interface Entry {
  link: string;
  /** This window's clock: when the link stops working. */
  expiresAt: number;
}

interface Waiter {
  path: string;
  resolve(link: string): void;
  reject(err: unknown): void;
  /** Store the result in the cache (false for a socket's per-attempt link). */
  cache: boolean;
}

const cache = new Map<string, Entry>();
const inflight = new Map<string, Promise<string>>();
const listeners = new Map<string, Set<() => void>>();
const refreshTimers = new Map<string, ReturnType<typeof setTimeout>>();
let queue: Waiter[] = [];

const isFresh = (e: Entry | undefined, now = Date.now()): e is Entry =>
  e !== undefined && now < e.expiresAt - REFRESH_BEFORE_MS;

function notify(path: string) {
  for (const l of listeners.get(path) ?? []) l();
}

/** While someone shows `path`, replace its link before it goes stale (an avatar left on screen for an hour). */
function scheduleRefresh(path: string, delay: number) {
  clearTimeout(refreshTimers.get(path));
  if (!listeners.get(path)?.size) return;
  refreshTimers.set(
    path,
    setTimeout(() => {
      refreshTimers.delete(path);
      if (!listeners.get(path)?.size) return;
      signedUrl(path).catch(() => scheduleRefresh(path, RETRY_MS));
    }, delay),
  );
}

function store(path: string, entry: Entry) {
  cache.set(path, entry);
  notify(path);
  scheduleRefresh(path, Math.max(0, entry.expiresAt - REFRESH_BEFORE_MS - Date.now()));
}

async function mintBatch(batch: Waiter[]) {
  const urls = [...new Set(batch.map((w) => w.path))];
  const sentAt = Date.now();
  try {
    const res = await apiFetch("/api/links", {
      method: "POST",
      body: { urls, ttlS: LINK_TTL_S },
      schema: mintLinksResponseSchema,
    });
    if (res.links.length !== urls.length)
      throw new Error("POST /api/links answered a different count");
    const expiresAt = sentAt + LINK_TTL_S * 1000;
    const byPath = new Map(urls.map((u, i) => [u, res.links[i] as string]));
    for (const w of batch) {
      const link = byPath.get(w.path) as string;
      if (w.cache) store(w.path, { link, expiresAt });
      w.resolve(link);
    }
  } catch (err) {
    for (const w of batch) w.reject(err);
  }
}

function flush() {
  const waiters = queue;
  queue = [];
  // Drop dead links nobody shows, so the cache doesn't grow with every path ever seen.
  const now = Date.now();
  for (const [p, e] of cache) if (now >= e.expiresAt && !listeners.get(p)?.size) cache.delete(p);
  // Split by distinct path, so a batch never holds more than the server's cap.
  const batches: Waiter[][] = [];
  const pathsIn: Set<string>[] = [];
  for (const w of waiters) {
    let i = pathsIn.findIndex((s) => s.has(w.path));
    if (i === -1) {
      i = pathsIn.findIndex((s) => s.size < MAX_LINKS_PER_BATCH);
      if (i === -1) {
        i = batches.length;
        batches.push([]);
        pathsIn.push(new Set());
      }
      pathsIn[i]?.add(w.path);
    }
    batches[i]?.push(w);
  }
  for (const b of batches) void mintBatch(b);
}

function enqueue(path: string, cacheResult: boolean): Promise<string> {
  return new Promise<string>((resolve, reject) => {
    if (queue.length === 0) void Promise.resolve().then(flush);
    queue.push({ path, resolve, reject, cache: cacheResult });
  });
}

/** Only this server's API paths are signed (the server refuses anything else, and one bad path fails a batch). */
function checkPath(path: string) {
  if (!path.startsWith("/api/")) throw new Error(`not an API path: ${path}`);
}

/**
 * A signed link for `path` (an `/api/…` path with its query). `fresh` mints a new link that isn't cached or shared:
 * a socket's link, minted for each connect attempt so it never starts out nearly expired.
 */
export function signedUrl(path: string, opts: { fresh?: boolean } = {}): Promise<string> {
  try {
    checkPath(path);
  } catch (err) {
    return Promise.reject(err);
  }
  if (opts.fresh) return enqueue(path, false);
  const hit = cache.get(path);
  if (isFresh(hit)) return Promise.resolve(hit.link);
  const pending = inflight.get(path);
  if (pending) return pending;
  const p = enqueue(path, true).finally(() => inflight.delete(path));
  inflight.set(path, p);
  return p;
}

/** A new signed link for a socket `path`, as a `ws:`/`wss:` URL on this origin: minted for each connect attempt and
 *  never from the cache, so it never starts out nearly expired. */
export async function signedSocketUrl(path: string): Promise<string> {
  const link = await signedUrl(path, { fresh: true });
  return `${location.protocol === "https:" ? "wss" : "ws"}://${location.host}${link}`;
}

/** Watch `path`'s link: mints it if none is fresh, and keeps it fresh while watched. */
function subscribe(path: string, onChange: () => void): () => void {
  let set = listeners.get(path);
  if (!set) {
    set = new Set();
    listeners.set(path, set);
  }
  set.add(onChange);
  const hit = cache.get(path);
  if (isFresh(hit)) scheduleRefresh(path, hit.expiresAt - REFRESH_BEFORE_MS - Date.now());
  else signedUrl(path).catch(() => scheduleRefresh(path, RETRY_MS));
  return () => {
    set.delete(onChange);
    if (set.size === 0) {
      listeners.delete(path);
      clearTimeout(refreshTimers.get(path));
      refreshTimers.delete(path);
    }
  };
}

/** The link shown for `path`: the latest minted, kept while its replacement is minted (it still has 10 s left).
 *  Not read against the clock, so the snapshot only changes when the store does. */
const current = (path: string): string | undefined => cache.get(path)?.link;

const SEP = "\n";

/**
 * Signed links for `paths`, keyed by path; a path without its link yet is missing. One request for every path that
 * needs one (100 per request), and each link is replaced before it expires while the component stays mounted.
 */
export function useSignedUrls(paths: readonly string[]): Map<string, string> {
  const key = paths.join(SEP);
  const subscribeAll = useMemo(() => {
    const list = key ? [...new Set(key.split(SEP))].filter((p) => p.startsWith("/api/")) : [];
    return (onChange: () => void) => {
      const offs = list.map((p) => subscribe(p, onChange));
      return () => {
        for (const off of offs) off();
      };
    };
  }, [key]);
  const snapshot = useSyncExternalStore(subscribeAll, () =>
    key
      ? key
          .split(SEP)
          .map((p) => current(p) ?? "")
          .join(SEP)
      : "",
  );
  return useMemo(() => {
    const links = snapshot.split(SEP);
    const out = new Map<string, string>();
    if (!key) return out;
    key.split(SEP).forEach((p, i) => {
      const l = links[i];
      if (l) out.set(p, l);
    });
    return out;
  }, [key, snapshot]);
}

/** The signed link for `path` (null: none), undefined until it's minted; kept fresh while mounted. */
export function useSignedUrl(path: string | null): string | undefined {
  const subscribeOne = useMemo(
    () => (path?.startsWith("/api/") ? (cb: () => void) => subscribe(path, cb) : () => () => {}),
    [path],
  );
  return useSyncExternalStore(subscribeOne, () => (path ? current(path) : undefined));
}

/** Forget every link (sign-out, and between tests). Waiters already queued still get their answer. */
export function clearSignedUrls(): void {
  cache.clear();
  for (const t of refreshTimers.values()) clearTimeout(t);
  refreshTimers.clear();
}

/**
 * Starts a download of `path` with a link minted (or reused) at the click: an anchor click on the signed link, so the
 * page stays where it is (the server answers `download=1` paths as attachments). Rejects when no link can be minted.
 */
export async function downloadSigned(path: string): Promise<void> {
  const a = document.createElement("a");
  a.href = await signedUrl(path);
  a.download = "";
  a.rel = "noopener";
  document.body.append(a);
  a.click();
  a.remove();
}
