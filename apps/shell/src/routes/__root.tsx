import { createRootRouteWithContext, Link, Outlet } from "@tanstack/react-router";
import type { Store } from "~/lib/store.ts";

export type RouterContext = { store: Store };

// Routes are code-based, not file-based: three routes don't need the router plugin's generator
// (a dependency and a generated file). PR3b adds `/w/$host/$` the same way.
export const rootRoute = createRootRouteWithContext<RouterContext>()({
  component: Outlet,
  notFoundComponent: NotFound,
});

function NotFound() {
  return (
    <main className="grid min-h-svh place-items-center px-4">
      <div className="max-w-[22rem] text-center">
        <h1 className="mb-2 font-heading text-[1.375rem] leading-7 font-bold">Nothing here yet</h1>
        <p className="mb-4 text-sm text-muted-foreground">
          This page arrives in the next update of the app.
        </p>
        <Link to="/" className="text-sm underline underline-offset-4">
          Back to your workspaces
        </Link>
      </div>
    </main>
  );
}
