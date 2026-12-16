// A workspace's service worker scope, `/w/<host>/`, and back. No DOM globals: the worker reads its host from its
// own scope with this.

/** A workspace key as the store holds it: a lowercase hostname, and (a dev build's localhost) a port. */
const HOST_KEY = /^[a-z0-9.-]+(?::\d{1,5})?$/;

export const isHostKey = (host: string): boolean =>
  HOST_KEY.test(host) && !host.startsWith(".") && !host.includes("..");

/** The scope path of a workspace's registration. Throws for a host that isn't a workspace key. */
export function workspaceScope(host: string): string {
  if (!isHostKey(host)) throw new Error(`not a workspace host: ${JSON.stringify(host)}`);
  return `/w/${host}/`;
}

/** The workspace host a registration's scope names (`https://x/w/a.example/` → "a.example"); null for `/`. */
export function scopeHost(scope: string): string | null {
  let pathname: string;
  try {
    pathname = new URL(scope).pathname;
  } catch {
    return null;
  }
  const match = /^\/w\/([^/]+)\/$/.exec(pathname);
  const host = match?.[1];
  return host !== undefined && isHostKey(host) ? host : null;
}
