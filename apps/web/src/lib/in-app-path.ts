/**
 * The path, query and hash of `href` when it names this server (same origin, not an `/api/` path and not a file:
 * downloads, assets, icons, /sw.js, /manifest.webmanifest and /offline.html must load as real files and never
 * route to NotFound), else null. A file is a last path segment with an extension. Opens in place in every mode.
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
  const last = url.pathname.slice(url.pathname.lastIndexOf("/") + 1);
  if (/\.[^.]+$/.test(last)) return null;
  return `${url.pathname}${url.search}${url.hash}`;
}
