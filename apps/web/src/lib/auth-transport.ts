/**
 * How a request to this server is authenticated (spec §4.6): in its own tab by the session cookie (`same-origin`), in
 * an embedded frame by the token the frame holds (`Authorization: Bearer`) and never by a cookie (`omit`: there the
 * cookie is third-party). The one place that difference lives; its only callers are the API (`lib/api-fetch.ts`) and
 * the auth client (`lib/auth-client.ts`). The page's own `fetch` is never changed, so nothing else on the page gets
 * the token.
 *
 * `lib/embedded.ts` tells this module whether the frame is embedded (`setFrameEmbedded`) and hands it the token
 * (`setFrameToken`): the shell's `token` at every boot (spec §7.1), or a sign-in's in the frame.
 */

/** localStorage key of the token's cache. The shell's registry is the source of truth; this only spares a round trip. */
export const FRAME_TOKEN_STORAGE_KEY = "bwn-frame-token";

let embedded = false;
/** The token in memory; undefined until it is first set or read from the cache. */
let token: string | null | undefined;

/** Every storage access is guarded: a frame's storage throws under the legacy third-party-cookie block. */
function readCache(): string | null {
  try {
    return window.localStorage.getItem(FRAME_TOKEN_STORAGE_KEY);
  } catch {
    return null;
  }
}

function writeCache(next: string | null): void {
  try {
    if (next === null) window.localStorage.removeItem(FRAME_TOKEN_STORAGE_KEY);
    else window.localStorage.setItem(FRAME_TOKEN_STORAGE_KEY, next);
  } catch {
    // Blocked storage: the token lives in memory only, and the shell hands it again at the next boot.
  }
}

/** The frame's session token (null: none). Held in memory, mirrored to localStorage as a cache only. */
export function setFrameToken(next: string | null): void {
  token = next;
  writeCache(next);
}

/** The token the frame holds: the one in memory, else the cached one, else null. */
export function frameToken(): string | null {
  if (token === undefined) token = readCache();
  return token;
}

/** Whether this window is embedded (a valid `shell-state` came). Set by `lib/embedded.ts` only. */
export function setFrameEmbedded(next: boolean): void {
  embedded = next;
}

/** The headers that authenticate a request to this server: the bearer when embedded with a token, else none. */
export function authHeaders(): Record<string, string> {
  const t = embedded ? frameToken() : null;
  return t ? { authorization: ["Bearer", t].join(" ") } : {};
}

/** A request's credentials mode: never a cookie when embedded, the same-origin cookie in its own tab. */
export function fetchCredentials(): RequestCredentials {
  return embedded ? "omit" : "same-origin";
}

function isSameOrigin(input: RequestInfo | URL): boolean {
  const raw = input instanceof Request ? input.url : String(input);
  try {
    return new URL(raw, window.location.href).origin === window.location.origin;
  } catch {
    return false;
  }
}

/**
 * `fetch` to this server, authenticated for the mode: embedded, the frame's token as the bearer and no cookie; in its
 * own tab, the same-origin cookie. A request to any other origin goes through untouched (never the token), and an
 * `Authorization` the caller set is kept.
 */
export function bearerFetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  if (!isSameOrigin(input)) return fetch(input, init);
  const headers = new Headers(
    init?.headers ?? (input instanceof Request ? input.headers : undefined),
  );
  for (const [k, v] of Object.entries(authHeaders())) if (!headers.has(k)) headers.set(k, v);
  return fetch(input, { ...init, headers, credentials: fetchCredentials() });
}
