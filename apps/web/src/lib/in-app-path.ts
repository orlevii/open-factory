/**
 * The path, query and hash of `href` when it names this server (same origin, not an `/api/` path: those are
 * downloads and raw files, which stay as links), else null. Opens in place in every mode.
 */
export function inAppPath(href: string, origin: string = location.origin): string | null {
  let url: URL;
  try {
    url = new URL(href, origin);
  } catch {
    return null;
  }
  if (url.origin !== origin) return null;
  if (url.pathname === "/api" || url.pathname.startsWith("/api/")) return null;
  return `${url.pathname}${url.search}${url.hash}`;
}
