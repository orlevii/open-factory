/** Static files the server serves beside the app: everything under these folders, and any one-segment file name. */
const FILE_FOLDERS = ["/assets/", "/icons/"];

/**
 * The path, query and hash of `href` when it names this server (same origin, not an `/api/` path and not a static
 * file: assets, icons, /sw.js, /manifest.webmanifest, /offline.html and the like must load as real files and never
 * route to NotFound), else null. A deeper path with a dot (`/agents/x/files/notes.md`, `/library/g/n/SKILL.md`) is an
 * app route: the file views are. Opens in place in every mode.
 */
export function inAppPath(href: string, origin: string = location.origin): string | null {
  let url: URL;
  try {
    url = new URL(href, origin);
  } catch {
    return null;
  }
  if (url.origin !== origin) return null;
  const { pathname } = url;
  if (pathname === "/api" || pathname.startsWith("/api/")) return null;
  if (FILE_FOLDERS.some((f) => pathname.startsWith(f))) return null;
  if (/^\/[^/]+\.[^/.]+$/.test(pathname)) return null;
  return `${pathname}${url.search}${url.hash}`;
}
