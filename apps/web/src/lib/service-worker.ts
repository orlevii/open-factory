const supported = () => typeof navigator !== "undefined" && "serviceWorker" in navigator;

/** Registers the offline-page worker once the page has loaded. No-op where unsupported and in tests. */
export function registerServiceWorker(): void {
  if (!supported() || import.meta.env.MODE === "test") return;
  window.addEventListener("load", () => {
    void navigator.serviceWorker.register("/sw.js", { scope: "/" }).catch(() => {});
  });
}

/** Resolves the active registration, or undefined when service workers are unsupported. */
export function serviceWorkerReady(): Promise<ServiceWorkerRegistration | undefined> {
  if (!supported()) return Promise.resolve(undefined);
  return navigator.serviceWorker.ready;
}
