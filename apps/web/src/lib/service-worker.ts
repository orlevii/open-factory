import { readEmbedCandidate, sessionStorageOrNull } from "@/lib/embedded";

const supported = () => typeof navigator !== "undefined" && "serviceWorker" in navigator;

/**
 * Registers the offline-page worker once the page has loaded. No-op where unsupported, in tests, and in a frame that
 * may be embedded: the shell owns workers there (spec §7.1).
 */
export function registerServiceWorker(): void {
  if (!supported() || import.meta.env.MODE === "test") return;
  if (
    readEmbedCandidate(
      location,
      sessionStorageOrNull(),
      window.parent !== window,
      location.ancestorOrigins,
    )
  )
    return;
  window.addEventListener("load", () => {
    void navigator.serviceWorker.register("/sw.js", { scope: "/" }).catch(() => {});
  });
}

/** Resolves the active registration, or undefined when service workers are unsupported. */
export function serviceWorkerReady(): Promise<ServiceWorkerRegistration | undefined> {
  if (!supported()) return Promise.resolve(undefined);
  return navigator.serviceWorker.ready;
}

/**
 * Asks the active worker to tell the server it handles a dismiss push (only such a worker is sent one). A worker
 * from before dismisses ignores the message, so its device keeps getting none until it updates.
 */
export function askWorkerToReport(): void {
  void serviceWorkerReady()
    .then((reg) => reg?.active?.postMessage({ type: "report-dismissable" }))
    .catch(() => {});
}

/** Subscribes to the worker's "open this url" messages (a notification click). Returns the unsubscribe. */
export function onWorkerOpen(fn: (url: string) => void): () => void {
  if (!supported()) return () => {};
  const handler = (event: MessageEvent) => {
    const data = event.data as { type?: unknown; url?: unknown } | null;
    if (data?.type === "open" && typeof data.url === "string") fn(data.url);
  };
  navigator.serviceWorker.addEventListener("message", handler);
  return () => navigator.serviceWorker.removeEventListener("message", handler);
}

/** A same-origin path, else "/": "//host", "/\\host" and "/<tab>/host" are read by browsers as another origin. */
export function sameOriginPath(url: string): string {
  return url.startsWith("/") &&
    !url.startsWith("//") &&
    !url.startsWith("/\\") &&
    !/[\t\n\r]/.test(url)
    ? url
    : "/";
}
