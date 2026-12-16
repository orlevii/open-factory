/**
 * How a request to this server is authenticated (spec §4.6): in its own tab by the session cookie (`same-origin`), in
 * an embedded frame by the token the frame holds (`Authorization: Bearer`) and never by a cookie (`omit`: there the
 * cookie is third-party). The one place that difference lives; its only callers are the API (`lib/api-fetch.ts`) and
 * the auth client (`lib/auth-client.ts`). The page's own `fetch` is never changed, so nothing else on the page gets
 * the token.
 *
 * `lib/embedded.ts` tells this module which shell embeds the frame, if any (`setFrameEmbedded`), and hands it the token
 * (`setFrameToken`): the shell's `token` at every boot (spec §7.1), or a sign-in's in the frame.
 */

/**
 * localStorage key of the token's cache, `{ shellOrigin, token }`. The shell's registry is the source of truth; this
 * only spares a round trip. The entry belongs to the shell that handed the token: where a frame's storage isn't
 * partitioned by top-level site, a frame under another shell must never use it, nor hand it to that shell.
 */
export const FRAME_TOKEN_STORAGE_KEY = "bwn-frame-token";

/** The embedding shell's origin (null: not embedded). */
let shellOrigin: string | null = null;
/** The token in memory; undefined until it is first set or read from the cache. */
let token: string | null | undefined;

function removeCache(): void {
  try {
    window.localStorage.removeItem(FRAME_TOKEN_STORAGE_KEY);
  } catch {
    // Blocked storage (the legacy third-party-cookie block): there is no cache.
  }
}

/** The token cached under `origin`; an entry of another shell, or a malformed one, is removed and gives null. */
function readCache(origin: string): string | null {
  let raw: string | null;
  try {
    raw = window.localStorage.getItem(FRAME_TOKEN_STORAGE_KEY);
  } catch {
    return null;
  }
  if (raw === null) return null;
  try {
    const entry: unknown = JSON.parse(raw);
    if (
      typeof entry === "object" &&
      entry !== null &&
      "shellOrigin" in entry &&
      "token" in entry &&
      entry.shellOrigin === origin &&
      typeof entry.token === "string"
    )
      return entry.token;
  } catch {
    // Not JSON: removed below.
  }
  removeCache();
  return null;
}

function writeCache(origin: string, next: string): void {
  try {
    window.localStorage.setItem(
      FRAME_TOKEN_STORAGE_KEY,
      JSON.stringify({ shellOrigin: origin, token: next }),
    );
  } catch {
    // Blocked storage: the token lives in memory only, and the shell hands it again at the next boot.
  }
}

/**
 * The frame's session token (null: none). Held in memory, and cached under the embedding shell's origin once it is
 * known (the shell sends `token` before its first `shell-state`, so `setFrameEmbedded` writes it then).
 */
export function setFrameToken(next: string | null): void {
  token = next;
  if (next === null) removeCache();
  else if (shellOrigin !== null) writeCache(shellOrigin, next);
}

/** The token the frame holds: the one in memory, else the one cached under this shell, else null. */
export function frameToken(): string | null {
  if (token !== undefined) return token;
  // Not embedded yet: no shell to read a cache for, and nothing is remembered, so a later shell can still read its own.
  if (shellOrigin === null) return null;
  token = readCache(shellOrigin);
  return token;
}

/**
 * The embedding shell's origin once a valid `shell-state` came, else null (not embedded). Set by `lib/embedded.ts`
 * only. A token already held is cached under it.
 */
export function setFrameEmbedded(origin: string | null): void {
  if (origin === shellOrigin) return;
  shellOrigin = origin;
  if (origin !== null && typeof token === "string") writeCache(origin, token);
}

/** The headers that authenticate a request to this server: the bearer when embedded with a token, else none. */
export function authHeaders(): Record<string, string> {
  const t = shellOrigin !== null ? frameToken() : null;
  return t ? { authorization: ["Bearer", t].join(" ") } : {};
}

/** A request's credentials mode: never a cookie when embedded, the same-origin cookie in its own tab. */
export function fetchCredentials(): RequestCredentials {
  return shellOrigin !== null ? "omit" : "same-origin";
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
