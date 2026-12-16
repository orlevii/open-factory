import type { WorkerEnv } from "@brownie/shared/push-worker";

/** The server's own worker: its API with the session cookie, the offline page, and the server's titles as sent. */
export const webWorkerEnv: WorkerEnv = {
  base: "",
  api: (path, init) => fetch(path, { ...init, credentials: "same-origin" }),
  offline: { kind: "page", cache: "bwn-offline-v1", url: "/offline.html" },
  title: async (payload) => payload.title,
  push: true,
};
