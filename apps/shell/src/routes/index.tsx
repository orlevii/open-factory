import { createRoute, useRouter } from "@tanstack/react-router";
import { useLayoutEffect } from "react";
import { FirstRun } from "~/features/add/first-run.tsx";
import { FrameUrlError, shellPath } from "~/lib/frame-url.ts";
import { useWorkspaces } from "~/workspaces/provider.tsx";
import { rootRoute } from "./__root.tsx";

// `/` is first run when there are no workspaces, else the workspace of the lowest order, at its last path.
export const indexRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/",
  component: Index,
});

/** `/w/<host><lastPath>` through the one builder; a stored path it refuses opens the workspace's root. */
function workspaceHref(host: string, lastPath: string): string {
  try {
    return shellPath(host, lastPath);
  } catch (error) {
    if (!(error instanceof FrameUrlError)) throw error;
    return shellPath(host, "/");
  }
}

function Index() {
  const { state, actions } = useWorkspaces();
  const router = useRouter();
  const first = state.workspaces[0];
  const href = first ? workspaceHref(first.host, first.lastPath) : null;
  // Through the history, not a router `redirect`: the router re-serializes a search it parses (`%20` → `+`), and
  // the stored path must reach the frame exactly as the server wrote it.
  useLayoutEffect(() => {
    if (href !== null) router.history.replace(href);
  }, [href, router]);
  if (href !== null) return null;
  return <FirstRun onAdded={(r) => actions.add(r)} onOpenExisting={(host) => actions.open(host)} />;
}
