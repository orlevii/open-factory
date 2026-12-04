/** The URL when it is http(s) with a host, else null: anything else renders nothing of the raw string
 *  (which could carry a port or a look-alike). */
export function parseUrl(url: string): URL | null {
  try {
    const u = new URL(url);
    return (u.protocol === "http:" || u.protocol === "https:") && u.hostname ? u : null;
  } catch {
    return null;
  }
}

/** The host from `new URL().hostname` (an IDN look-alike shows as `xn--…`, a port never shows), or "". */
export const hostOf = (url: string): string => parseUrl(url)?.hostname ?? "";
