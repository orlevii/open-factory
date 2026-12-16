/**
 * `<origin><path>`, or null unless `origin` is a bare origin (scheme, host, port: no path, user or trailing slash)
 * and the path resolves on exactly that origin. Every call the shell (or its worker) makes with a bearer is built
 * here, so a path like `//other.example/x` can never take the bearer elsewhere. No imports: the worker uses it.
 */
export function onOrigin(origin: string, path: string): URL | null {
  let url: URL;
  try {
    url = new URL(path, origin);
  } catch {
    return null;
  }
  return url.origin === origin ? url : null;
}
