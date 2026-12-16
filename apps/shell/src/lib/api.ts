/**
 * The shell's calls to a workspace's server with its bearer (spec §5, §8.2). Every call goes to the workspace's
 * stored origin only (never a URL from a response), with no cookies, no referrer, and no redirect followed: the
 * bearer is for that origin and nothing else.
 */
import { shellUnreadSchema } from "@brownie/shared";

const UNREAD_TIMEOUT_MS = 10_000;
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
