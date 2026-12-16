/**
 * How a request to this server is authenticated (spec §4.6): in its own tab by the session cookie, in an embedded
 * frame also by the token the frame holds (`Authorization: Bearer`). The one place that difference lives; its only
 * callers are the API (`lib/api-fetch.ts`) and the auth client (`lib/auth-client.ts`). The page's own `fetch` is
 * never changed, so nothing else on the page gets the token.
 */
import { embeddedToken } from "./embedded";

function isSameOrigin(input: RequestInfo | URL): boolean {
  const raw = input instanceof Request ? input.url : String(input);
  try {
    return new URL(raw, window.location.href).origin === window.location.origin;
  } catch {
    return false;
  }
}

/**
 * `fetch`, plus the frame's token as the bearer on a request to this server while embedded with one. A request to
 * any other origin never carries it, and an `Authorization` the caller set is kept.
 */
export function bearerFetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const token = embeddedToken();
  if (!token || !isSameOrigin(input)) return fetch(input, init);
  const headers = new Headers(
    init?.headers ?? (input instanceof Request ? input.headers : undefined),
  );
  if (!headers.has("authorization")) headers.set("authorization", ["Bearer", token].join(" "));
  return fetch(input, { ...init, headers });
}
