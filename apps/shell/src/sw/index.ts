// The shell's service worker, built into one classic script at /sw.js (@brownie/shared/sw-plugin) and registered at
// `/` and at each `/w/<host>/` (push/registrations.ts). Its scope says which one it is.
import { installWorker } from "@brownie/shared/push-worker";
import { shellWorkerEnv } from "./env.ts";

declare const self: ServiceWorkerGlobalScope;
/** This build's id (vite.config.ts). */
declare const __SHELL_BUILD__: string;
/** The build's files, for the offline launch (vite.config.ts). */
declare const __SHELL_ASSETS__: string[];

installWorker(
  self,
  shellWorkerEnv({
    scope: self.registration.scope,
    build: __SHELL_BUILD__,
    assets: __SHELL_ASSETS__,
  }),
);
