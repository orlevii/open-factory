// The server's own service worker, built into one classic script at /sw.js (@brownie/shared/sw-plugin).
import { installWorker } from "@brownie/shared/push-worker";
import { webWorkerEnv } from "./env";

declare const self: ServiceWorkerGlobalScope;

installWorker(self, webWorkerEnv);
