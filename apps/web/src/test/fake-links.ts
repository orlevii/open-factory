import { MAX_LINKS_PER_BATCH, mintLinksBodySchema } from "@brownie/shared";
import { vi } from "vitest";
import { type Handler, json } from "./mock-api";

/**
 * The server's `POST /api/links`, for `mockApi({ "POST /api/links": mintLinks() })`: each path comes back with
 * `uid`, `sid`, `exp` and a `sig` that differs on every mint (so a test can tell a re-mint from a cached link),
 * valid `ttlS` seconds (60 by default) on the test's clock. A body the server would refuse gets its 400, and as on
 * the server one path that doesn't resolve inside /api/ (`/api/../x`) fails the whole batch with `invalid_link`.
 */
export function mintLinks(): Handler {
  let n = 0;
  return (body) => {
    const parsed = mintLinksBodySchema.safeParse(body);
    if (!parsed.success || parsed.data.urls.length > MAX_LINKS_PER_BATCH)
      return json({ error: { code: "invalid_request", message: "bad body" } }, 400);
    const bad = parsed.data.urls.find(
      (u) => !u.startsWith("/api/") || !new URL(u, "http://x").pathname.startsWith("/api/"),
    );
    if (bad)
      return json({ error: { code: "invalid_link", message: "not signable", url: bad } }, 400);
    const ttlS = Math.min(parsed.data.ttlS ?? 60, 300);
    const exp = Math.floor(Date.now() / 1000) + ttlS;
    const links = parsed.data.urls.map((u) => {
      n++;
      return `${u}${u.includes("?") ? "&" : "?"}uid=u1&sid=s1&exp=${exp}&sig=sig${n}`;
    });
    return json({ links, expiresAt: new Date(exp * 1000).toISOString() });
  };
}

/** The `POST /api/links` requests in `calls` (from `mockApi`), as the url lists they asked for. */
export const mintRequests = (calls: { method: string; url: string; body: unknown }[]) =>
  calls
    .filter((c) => c.method === "POST" && c.url === "/api/links")
    .map((c) => (c.body as { urls: string[] }).urls);

/**
 * Answer `POST /api/links` (as `mintLinks`) in front of whatever `fetch` the test has stubbed, which still answers
 * every other request: for tests whose sockets mint a link before they connect.
 */
export function withMintedLinks(): void {
  const mint = mintLinks();
  const inner = globalThis.fetch;
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) =>
      String(input) === "/api/links" && init?.method === "POST"
        ? mint(JSON.parse(String(init.body)), "/api/links")
        : inner(input, init),
    ),
  );
}
