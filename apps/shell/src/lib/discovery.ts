import { shellDiscoverySchema } from "@brownie/shared";
import type { z } from "zod";

export type Discovery = z.infer<typeof shellDiscoverySchema>;

export type DiscoveryResult =
  | { kind: "offline" }
  | { kind: "unreachable" }
  | { kind: "not-brownie" }
  | { kind: "ok"; info: Discovery };

const TIMEOUT_MS = 10_000;

/**
 * Asks `<origin>/api/shell` whether it is a Brownie server (spec §5.5; the design's checks 4 and 5). The request is
 * a simple CORS GET: no custom headers and no credentials, so it never preflights and works from any origin. A
 * network error or the timeout is `unreachable` (a page can't tell a certificate error from either). A redirect
 * (not followed), a non-2xx, a body that isn't JSON, a shape that doesn't parse, or a body naming another origin
 * (a server must not claim another's identity) is `not-brownie`.
 */
export async function discover(
  origin: string,
  fetchImpl: typeof fetch = fetch,
): Promise<DiscoveryResult> {
  if (typeof navigator !== "undefined" && navigator.onLine === false) return { kind: "offline" };
  let res: Response;
  try {
    res = await fetchImpl(`${origin}/api/shell`, {
      credentials: "omit",
      // A redirect isn't followed: the server answered, but not with its discovery (a login wall, another
      // host), so it is `not-brownie` (the opaque redirect isn't ok). "error" would throw and read as
      // unreachable, which tells the person the server is down when it answered.
      redirect: "manual",
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch {
    return { kind: "unreachable" };
  }
  if (!res.ok) return { kind: "not-brownie" };
  let body: unknown;
  try {
    body = await res.json();
  } catch (e) {
    // The timeout can fire while the body is still arriving: that's the network, not the body.
    return isNetworkError(e) ? { kind: "unreachable" } : { kind: "not-brownie" };
  }
  const parsed = shellDiscoverySchema.safeParse(body);
  if (!parsed.success || parsed.data.origin !== origin) return { kind: "not-brownie" };
  return { kind: "ok", info: parsed.data };
}

function isNetworkError(e: unknown): boolean {
  return (
    e instanceof TypeError ||
    (e instanceof DOMException && (e.name === "TimeoutError" || e.name === "AbortError"))
  );
}
