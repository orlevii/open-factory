/**
 * The shell's calls to a workspace's server with its bearer (spec §5, §8.2). Every call goes to the workspace's
 * stored origin only (never a URL from a response), with no cookies, no referrer, and no redirect followed: the
 * bearer is for that origin and nothing else.
 */
import { shellClaimResponseSchema, shellUnreadSchema } from "@brownie/shared";

const UNREAD_TIMEOUT_MS = 10_000;
const CLAIM_TIMEOUT_MS = 10_000;
const SIGN_OUT_TIMEOUT_MS = 10_000;
const MAX_COUNT = 1_000_000;

/** The person's unread count, or signed out (a 401: the token no longer works), or null (any other failure). */
export type UnreadAnswer = { count: number } | { signedOut: true } | null;

/** `<origin><path>`, or null unless `origin` is a bare origin (scheme, host, port: no path, user or trailing slash). */
function onOrigin(origin: string, path: string): URL | null {
  let url: URL;
  try {
    url = new URL(path, origin);
  } catch {
    return null;
  }
  return url.origin === origin ? url : null;
}

/** `GET <origin>/api/shell/unread` with the bearer. The answer is parsed, never trusted: the count is clamped. */
export async function fetchUnread(
  origin: string,
  token: string,
  fetchImpl: typeof fetch,
): Promise<UnreadAnswer> {
  const url = onOrigin(origin, "/api/shell/unread");
  if (url === null) return null;
  try {
    const res = await fetchImpl(url.href, {
      method: "GET",
      headers: { authorization: `Bearer ${token}` },
      credentials: "omit",
      // A redirect is a failure, never followed: the bearer would go with it.
      redirect: "error",
      referrerPolicy: "no-referrer",
      cache: "no-store",
      signal: AbortSignal.timeout(UNREAD_TIMEOUT_MS),
    });
    if (res.status === 401) return { signedOut: true };
    if (res.status !== 200) return null;
    const parsed = shellUnreadSchema.safeParse(await res.json());
    if (!parsed.success) return null;
    return { count: Math.min(MAX_COUNT, Math.max(0, Math.floor(parsed.data.count))) };
  } catch {
    // Offline, a timeout, a refused redirect, CORS, or a body that isn't JSON.
    return null;
  }
}

/**
 * The answer to an add code: this device's new session and the account it signs in as, or why not. `code_invalid`
 * covers a used, expired or unknown code alike (the server doesn't say which); `unreachable` is any other failure.
 */
export type ClaimAnswer =
  | { ok: true; token: string; user: { name: string; email: string } }
  | { ok: false; reason: "code_invalid" | "rate_limited" | "unreachable" };

/**
 * `POST <origin>/api/shell/claim` with the one-time code (spec §5.3). No bearer: the code is the credential. It
 * goes in the body only, never in a URL, a log or an error.
 */
export async function claimCode(
  origin: string,
  code: string,
  fetchImpl: typeof fetch,
): Promise<ClaimAnswer> {
  const url = onOrigin(origin, "/api/shell/claim");
  if (url === null) return { ok: false, reason: "unreachable" };
  try {
    const res = await fetchImpl(url.href, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ code }),
      credentials: "omit",
      // A redirect is a failure, never followed: the code would go with it.
      redirect: "error",
      referrerPolicy: "no-referrer",
      cache: "no-store",
      signal: AbortSignal.timeout(CLAIM_TIMEOUT_MS),
    });
    if (res.status === 400) return { ok: false, reason: "code_invalid" };
    if (res.status === 429) return { ok: false, reason: "rate_limited" };
    if (res.status !== 200) return { ok: false, reason: "unreachable" };
    const parsed = shellClaimResponseSchema.safeParse(await res.json());
    if (!parsed.success) return { ok: false, reason: "unreachable" };
    return { ok: true, token: parsed.data.token, user: parsed.data.user };
  } catch {
    // Offline, a timeout, a refused redirect, CORS, or a body that isn't JSON. Nothing is logged: the error may
    // carry the request.
    return { ok: false, reason: "unreachable" };
  }
}

/**
 * Ends the workspace's session on its server (spec §4.5): the bearer, never cookies. A failure is swallowed: the
 * shell forgets the token either way, and the session ends on its own when it expires.
 */
export async function signOutRemote(
  origin: string,
  token: string,
  fetchImpl: typeof fetch,
): Promise<void> {
  const url = onOrigin(origin, "/api/auth/sign-out");
  if (url === null) return;
  try {
    await fetchImpl(url.href, {
      method: "POST",
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      body: "{}",
      credentials: "omit",
      // The bearer is for this origin only: a redirect is a failure, never followed.
      redirect: "error",
      referrerPolicy: "no-referrer",
      cache: "no-store",
      signal: AbortSignal.timeout(SIGN_OUT_TIMEOUT_MS),
    });
  } catch {
    // Offline, a timeout, or the server is gone.
  }
}
