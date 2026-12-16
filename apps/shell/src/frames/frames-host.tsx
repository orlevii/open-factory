import { use } from "react";
import { FramePathsContext, frameVersion, useWorkspaces } from "~/workspaces/provider.tsx";
import { WorkspaceFrame } from "./workspace-frame.tsx";

/**
 * One frame per live workspace; only the current one is shown. The frames render in host order, not LRU order:
 * moving an iframe in the DOM reloads it, and a keyed list whose order changes makes React move its nodes.
 */
export function FramesHost() {
  const { state } = useWorkspaces();
  const paths = use(FramePathsContext);
  const hosts = [...state.live].sort();
  return (
    <div className="fixed inset-0" hidden={state.current === null}>
      {hosts.map((host) => {
        const ws = state.workspaces.find((w) => w.host === host);
        const v = ws ? frameVersion(ws) : null;
        if (!ws || v === null) return null;
        return (
          <WorkspaceFrame
            key={host}
            host={host}
            origin={ws.origin}
            name={ws.name}
            v={v}
            initialPath={paths[host] ?? ws.lastPath}
            hidden={host !== state.current}
          />
        );
      })}
    </div>
  );
}
