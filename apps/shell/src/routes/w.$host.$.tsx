import { createRoute } from "@tanstack/react-router";
import { useWorkspaces } from "~/workspaces/provider.tsx";
import { NotFound, rootRoute } from "./__root.tsx";

/**
 * `/w/<host><path>`: one workspace at a server path. The frame itself is drawn by the root's frames host, so this
 * route never owns (or remounts) it. The provider reads `$host` and the path straight from the history (undecoded):
 * a change of `$host` opens that workspace, a change of only the path does nothing (the frame moved first). What's
 * left here is the URL that names nothing: a host that isn't added, or a path the frame URL builder refuses.
 */
export const workspaceRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/w/$host/$",
  component: Workspace,
});

function Workspace() {
  const { state } = useWorkspaces();
  // The trust bar and the state panels are drawn with the frames (frames-host.tsx).
  return state.current === null ? <NotFound /> : null;
}
