/**
 * The page's side of a notification click (spec §9): the worker focuses an open window of the app and posts it
 * `{ type: "open", url }`, the shell URL to show (`/w/<host><path>`, or `/` for the app). The URL is untrusted data:
 * only a same-origin `/w/<stored host>/…` path that the frame URL builder accepts opens anything, and only as sent:
 * a dot segment (`/w/a/../b/…`, raw or percent-encoded) or an encoded slash, which resolving would turn into another
 * workspace's page, opens nothing. `/` (the workspace is gone) and anything else leave the focused window where it
 * is, on its workspace.
 */
import { FrameUrlError, parseShellPath, shellPath } from "~/lib/frame-url.ts";

/** The workspace and its server path the URL names, or null: nothing to open. */
export function openTarget(
  url: unknown,
  stored: (host: string) => boolean,
  origin: string = location.origin,
): { host: string; path: string } | null {
  // A path only: an absolute URL, `//host` or a backslash is never one the worker sends.
  if (typeof url !== "string" || !url.startsWith("/") || url.startsWith("//") || url.includes("\\"))
    return null;
  let parsed: URL;
  try {
    parsed = new URL(url, origin);
  } catch {
    return null;
  }
  if (parsed.origin !== origin) return null;
  const named = parseShellPath(parsed.pathname);
  if (named === null || !stored(named.host)) return null;
  // The URL as sent names that workspace, before anything is resolved, and has no segment that resolving changes.
  if (!namesAsSent(url, named.host)) return null;
  try {
    const href = shellPath(named.host, named.path + parsed.search + parsed.hash);
    return { host: named.host, path: href.slice(`/w/${named.host}`.length) || "/" };
  } catch (error) {
    if (error instanceof FrameUrlError) return null;
    throw error;
  }
}

/** Whether the raw path is `/w/<host>` then its end, `/`, `?` or `#`, with no dot segment or encoded slash in it. */
function namesAsSent(url: string, host: string): boolean {
  const prefix = `/w/${host}`;
  if (!url.startsWith(prefix) || !/^(?:$|[/?#])/.test(url.slice(prefix.length))) return false;
  const pathname = url.split(/[?#]/, 1)[0] ?? "";
  if (/%2f|%5c/i.test(pathname)) return false;
  return !pathname.split("/").some((segment) => {
    const plain = segment.replace(/%2e/gi, ".");
    return plain === "." || plain === "..";
  });
}

/**
 * Hands each `open` message from this origin's workers to `onOpen`, with its URL as sent. Returns the unsubscribe.
 * A browser without service workers gets nothing.
 */
export function listenForWorkerOpen(
  container: ServiceWorkerContainer | undefined,
  onOpen: (url: unknown) => void,
): () => void {
  if (!container) return () => {};
  const listener = (e: Event) => {
    const data: unknown = (e as MessageEvent).data;
    if (typeof data === "object" && data !== null && (data as { type?: unknown }).type === "open")
      onOpen((data as { url?: unknown }).url);
  };
  container.addEventListener("message", listener);
  // Messages a worker posted before this listener existed are held until the page starts them.
  container.startMessages?.();
  return () => container.removeEventListener("message", listener);
}
