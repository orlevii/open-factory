import { createRouter, type RouterHistory } from "@tanstack/react-router";
import type { Store } from "~/lib/store.ts";
import { rootRoute } from "~/routes/__root.tsx";
import { addRoute } from "~/routes/add.tsx";
import { indexRoute } from "~/routes/index.tsx";
import { workspaceRoute } from "~/routes/w.$host.$.tsx";

const routeTree = rootRoute.addChildren([indexRoute, addRoute, workspaceRoute]);

/** `history` is for tests (a memory history); the app uses the browser's. */
export function createShellRouter(store: Store, opts: { history?: RouterHistory } = {}) {
  return createRouter({
    routeTree,
    context: { store },
    defaultPreload: "intent",
    ...(opts.history ? { history: opts.history } : {}),
  });
}

declare module "@tanstack/react-router" {
  interface Register {
    router: ReturnType<typeof createShellRouter>;
  }
}
