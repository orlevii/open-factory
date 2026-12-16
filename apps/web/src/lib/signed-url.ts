import { ApiError, MAX_LINKS_PER_BATCH, mintLinksResponseSchema } from "@brownie/shared";
import { useMemo, useSyncExternalStore } from "react";
import { apiFetch } from "./api-fetch";

/**
 * Signed links for every URL the browser loads by itself (`<img>`, downloads, sockets; spec §4.6): the session
 * cookie is third-party inside the shell's frame, so these carry the session in a short-lived signed query
 * instead. One code path in every mode.
 *
 * Paths asked for in the same tick go to `POST /api/links` together (at most 100 per request), a link is reused
 * until 10 s before it expires, and a path already being minted isn't asked for twice. A failed mint is never
 * cached: the next ask tries again. A batch the server refuses (one bad path fails the whole request) is split until
 * the bad path is alone, so only its own askers fail.
 */

/** The life asked for each link. Expiry is reckoned on this window's clock from when the request was sent, never
 *  by comparing the server's `expiresAt` with this clock (a skewed clock would re-mint in a loop or hold dead links). */
export const LINK_TTL_S = 60;
/** A cached link is replaced this long before it expires, so a link handed out always has time left to load. */
export const REFRESH_BEFORE_MS = 10_000;
/** After a failed mint of a link someone is showing, how long until it tries again: doubled for each failure in a
 *  row up to MAX_RETRY_MS, and jittered so watchers of many paths don't all retry in the same tick. */
const RETRY_MS = 5_000;
const MAX_RETRY_MS = 60_000;
/** The longest path the server signs (`mintLinksBodySchema`). */
const MAX_PATH_LENGTH = 4096;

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
/** Failed mints in a row, per path, for the retry's backoff. */
const failures = new Map<string, number>();
let queue: Waiter[] = [];
/** Bumped by `clearSignedUrls`: a mint sent under an older generation belongs to another session, and its answer
 *  is never used. */
let generation = 0;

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
      signedUrl(path).catch(() => retryLater(path));
    }, delay),
  );
}

/** After a failed mint of a watched path: try again later, backing off while it keeps failing. */
function retryLater(path: string) {
  const n = Math.max(1, failures.get(path) ?? 1);
  const backoff = Math.min(MAX_RETRY_MS, RETRY_MS * 2 ** (n - 1));
  scheduleRefresh(path, backoff / 2 + Math.random() * (backoff / 2));
}

function store(path: string, entry: Entry) {
  failures.delete(path);
  cache.set(path, entry);
  notify(path);
  scheduleRefresh(path, Math.max(0, entry.expiresAt - REFRESH_BEFORE_MS - Date.now()));
}

/** Ask again, under the current session, for a waiter whose mint was sent under an older one. */
function askAgain(w: Waiter) {
  (w.cache ? signedUrl(w.path) : enqueue(w.path, false)).then(w.resolve, w.reject);
}

async function mintBatch(batch: Waiter[]): Promise<void> {
  const gen = generation;
  const urls = [...new Set(batch.map((w) => w.path))];
  const sentAt = Date.now();
  let byPath: Map<string, string> | undefined;
  let error: unknown;
  try {
    const res = await apiFetch("/api/links", {
      method: "POST",
      body: { urls, ttlS: LINK_TTL_S },
      schema: mintLinksResponseSchema,
    });
    if (res.links.length !== urls.length)
      throw new Error("POST /api/links answered a different count");
    byPath = new Map(urls.map((u, i) => [u, res.links[i] as string]));
  } catch (err) {
    error = err;
  }
  // The session changed while this was out: its links (or its failure) belong to the old one.
  if (gen !== generation) {
    for (const w of batch) askAgain(w);
    return;
  }
  if (byPath) {
    const expiresAt = sentAt + LINK_TTL_S * 1000;
    for (const w of batch) {
      const link = byPath.get(w.path) as string;
      if (w.cache) store(w.path, { link, expiresAt });
      w.resolve(link);
    }
    return;
  }
  // One path the server refuses fails the whole batch: split it until the bad path is alone.
  if (error instanceof ApiError && error.status === 400 && urls.length > 1) {
    const half = new Set(urls.slice(0, Math.ceil(urls.length / 2)));
    await Promise.all([
      mintBatch(batch.filter((w) => half.has(w.path))),
      mintBatch(batch.filter((w) => !half.has(w.path))),
    ]);
    return;
  }
  for (const p of urls) failures.set(p, (failures.get(p) ?? 0) + 1);
  for (const w of batch) w.reject(error);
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

/** Only this server's API paths are signed: what the server is sure to refuse is refused here, without a request. */
function checkPath(path: string) {
  if (!path.startsWith("/api/")) throw new Error(`not an API path: ${path}`);
  if (path.length > MAX_PATH_LENGTH) throw new Error("path too long to sign");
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
  const p = enqueue(path, true).finally(() => {
    // A session change may have put a newer mint in its place.
    if (inflight.get(path) === p) inflight.delete(path);
  });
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
  else signedUrl(path).catch(() => retryLater(path));
  return () => {
    set.delete(onChange);
    if (set.size === 0) {
      listeners.delete(path);
      failures.delete(path);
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

/**
 * Forget every link: the session ended or changed (sign-out, a new token, and between tests). A mint still out is
 * never used: whoever waits on it gets a link minted after this. What is on screen shows nothing until its new link,
 * minted at once, arrives.
 */
export function clearSignedUrls(): void {
  generation++;
  cache.clear();
  inflight.clear();
  failures.clear();
  for (const t of refreshTimers.values()) clearTimeout(t);
  refreshTimers.clear();
  for (const path of listeners.keys()) {
    notify(path);
    signedUrl(path).catch(() => retryLater(path));
  }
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
