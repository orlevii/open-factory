import { createRouter } from "@tanstack/react-router";
import type { Store } from "~/lib/store.ts";
import { rootRoute } from "~/routes/__root.tsx";
import { addRoute } from "~/routes/add.tsx";
import { indexRoute } from "~/routes/index.tsx";

const routeTree = rootRoute.addChildren([indexRoute, addRoute]);

export function createShellRouter(store: Store) {
  return createRouter({ routeTree, context: { store }, defaultPreload: "intent" });
}

declare module "@tanstack/react-router" {
  interface Register {
    router: ReturnType<typeof createShellRouter>;
  }
}
