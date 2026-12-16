/**
 * The shell's service worker registrations (spec §9): one script, `/sw.js?v=<build>`, registered at `/` for the app
 * (its offline launch; it never handles push) and at `/w/<host>/` for each workspace that notifies (its own push
 * subscription, made with that server's key).
 *
 * The page is outside a workspace's scope, so it waits on that registration's own worker becoming active, never on
 * `navigator.serviceWorker.ready`, which never resolves for a page outside the scope.
 */
import type { Workspace } from "../lib/store.ts";
import { SHELL_BUILD } from "./build.ts";
import { workspaceScope } from "./scope.ts";

export { setBadgeFromStore } from "./badge.ts";
export { scopeHost } from "./scope.ts";

/** The one worker script, versioned by build so a deploy replaces every registration's worker. */
export const WORKER_URL = `/sw.js?v=${encodeURIComponent(SHELL_BUILD)}`;

type ScriptUrlPolicy = { createScriptURL(url: string): unknown };
type TrustedTypesFactory = {
  createPolicy(name: string, rules: { createScriptURL(url: string): string }): ScriptUrlPolicy;
};

let policy: ScriptUrlPolicy | undefined;

/**
 * The worker script's URL as the page's Trusted Types (CSP `require-trusted-types-for 'script'`) accept it: through
 * the shell's one script-URL policy, which passes exactly WORKER_URL and refuses anything else. A browser without
 * Trusted Types takes the string.
 */
function workerScriptUrl(): string {
  const tt = (globalThis as { trustedTypes?: TrustedTypesFactory }).trustedTypes;
  if (!tt) return WORKER_URL;
  policy ??= tt.createPolicy("brownie-sw", {
    createScriptURL(url) {
      if (url !== WORKER_URL)
        throw new TypeError("only the shell's worker script may be registered");
      return url;
    },
  });
  // A TrustedScriptURL, which `register` takes where a string goes.
  return policy.createScriptURL(WORKER_URL) as string;
}

const register = (container: ServiceWorkerContainer, scope: string) =>
  // The script is served no-store; `updateViaCache: "none"` keeps the browser from its HTTP cache on update checks.
  container.register(workerScriptUrl(), { scope, updateViaCache: "none" });

/** Registers the app's worker at `/`. It serves the offline launch and has no push subscription. */
export async function registerApp(
  container: ServiceWorkerContainer = navigator.serviceWorker,
): Promise<void> {
  await register(container, "/");
}

/**
 * On each start, after `registerApp`: registers again (with this build's script) each workspace that has a worker or
 * a subscription, so its worker updates to this build with the app's. Without it a workspace worker kept an older
 * build, whose cache the app's new worker drops on activate. Waits for no worker; a refused registration is skipped.
 */
export async function refreshWorkspaces(
  workspaces: readonly Pick<Workspace, "host" | "pushSubscriptionId">[],
  container: ServiceWorkerContainer = navigator.serviceWorker,
): Promise<void> {
  await Promise.all(
    workspaces.map(async (ws) => {
      try {
        const scope = new URL(workspaceScope(ws.host), location.origin).href;
        const own = (await container.getRegistration(scope))?.scope === scope;
        if (own || ws.pushSubscriptionId !== null)
          await register(container, workspaceScope(ws.host));
      } catch {
        // This workspace's worker updates on its own later (the browser's update check).
      }
    }),
  );
}

/** Resolves once the registration has an active worker; rejects when its new worker turns redundant. */
function whenActive(reg: ServiceWorkerRegistration): Promise<ServiceWorkerRegistration> {
  if (reg.active) return Promise.resolve(reg);
  const worker = reg.installing ?? reg.waiting;
  if (!worker) return Promise.reject(new Error("the registration has no worker"));
  return new Promise((resolve, reject) => {
    worker.addEventListener("statechange", () => {
      if (worker.state === "activated") resolve(reg);
      else if (worker.state === "redundant") reject(new Error("the worker failed to install"));
    });
  });
}

/** Registers the worker at `/w/<host>/` and resolves with the registration once its worker is active. */
export async function registerWorkspace(
  host: string,
  container: ServiceWorkerContainer = navigator.serviceWorker,
): Promise<ServiceWorkerRegistration> {
  const scope = workspaceScope(host);
  return whenActive(await register(container, scope));
}

/** Unregisters the workspace's own registration; the app's at `/` (whose scope covers it too) is never touched. */
export async function unregisterWorkspace(
  host: string,
  container: ServiceWorkerContainer = navigator.serviceWorker,
): Promise<void> {
  const scope = new URL(workspaceScope(host), location.origin).href;
  const reg = await container.getRegistration(scope);
  if (reg && reg.scope === scope) await reg.unregister();
}
