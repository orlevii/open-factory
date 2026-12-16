/**
 * The one-time add code a server's "Open in the Brownie app" link brings: `/add?server=<host>#code=<code>`
 * (spec §5.3). It is read once at page load, before the router starts or anything goes on the network, and the
 * fragment is cut from the address bar (and the history entry) at once. From then on it lives only here, in memory,
 * until the add that uses it: never in React state, the router, storage or the workspace record.
 *
 * Nothing is claimed before Continue (R17), and only for the link's own server: whatever the attempt gives, the
 * code is dropped.
 */
import { canonicalHost } from "~/lib/host.ts";

/** The server mints 32 random bytes in base64url; anything outside that alphabet (or the contract's 200) is no code. */
const CODE = /^[A-Za-z0-9_-]{1,200}$/;

let held: { server: string; code: string } | null = null;

/**
 * Call once at load, before the router reads the address. A `#code=` fragment is always removed; the code is kept
 * only on `/add` with a `?server=` and only when it is well formed.
 */
export function captureArrivalCode(): void {
  held = null;
  const { hash, pathname, search } = window.location;
  if (hash.length < 2) return;
  const code = new URLSearchParams(hash.slice(1)).get("code");
  if (code === null) return;
  // `null` state: nothing of the arrival (the code included) stays in the history entry.
  window.history.replaceState(null, "", pathname + search);
  const server = new URLSearchParams(search).get("server");
  if (pathname !== "/add" || !server || !CODE.test(code)) return;
  held = { server, code };
}

const hostOf = (server: string) => {
  const parsed = canonicalHost(server, { dev: import.meta.env.DEV });
  return parsed.ok ? parsed.host : null;
};

/**
 * The held code, when the add that just passed its checks (`host`) is the link's own server and the page still
 * shows the link's `?server=` (`server`); otherwise null. Either way the code is gone after this call: one attempt.
 */
export function takeArrivalCode(server: string | undefined, host: string): string | null {
  const arrival = held;
  held = null;
  if (arrival === null || server === undefined) return null;
  return hostOf(arrival.server) === host && hostOf(server) === host ? arrival.code : null;
}

/** Drops the held code unused (the person left the arrival page). */
export function dropArrivalCode(): void {
  held = null;
}
