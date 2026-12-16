import { use } from "react";
import { coversFrame, StatePanel } from "~/features/states/state-panel.tsx";
import { TrustBar } from "~/features/trust-bar.tsx";
import {
  FramePathsContext,
  findWorkspace,
  frameVersion,
  useWorkspaces,
} from "~/workspaces/provider.tsx";
import { WorkspaceFrame } from "./workspace-frame.tsx";

/**
 * One frame per live workspace (the pending add included); only the current one is shown, under the trust bar and over
 * which the current workspace's state panel is drawn. The frames render in host order, not LRU order:
 * moving an iframe in the DOM reloads it, and a keyed list whose order changes makes React move its nodes.
 */
export function FramesHost() {
  const { state } = useWorkspaces();
  const paths = use(FramePathsContext);
  const hosts = [...state.live].sort();
  const covered = coversFrame(state.current === null ? undefined : state.status[state.current]);
  return (
    <div className="absolute inset-0 flex flex-col" hidden={state.current === null}>
      <TrustBar />
      <div className="relative min-h-0 flex-1">
        {hosts.map((host) => {
          const ws = findWorkspace(state, host);
          const v = ws ? frameVersion(ws) : null;
          if (!ws || v === null) return null;
          const reloads = state.reloads[host] ?? 0;
          return (
            <WorkspaceFrame
              // A lifted failure remounts the frame (a new key), from the last path it reported.
              // A new contract version remounts it too, at the new `v`.
              key={`${host}:${v}:${reloads}`}
              host={host}
              origin={ws.origin}
              name={ws.name}
              v={v}
              initialPath={reloads > 0 ? ws.lastPath : (paths[host] ?? ws.lastPath)}
              hidden={host !== state.current}
              loading={state.status[host] === "loading" || state.status[host] === "pending-add"}
              covered={covered && host === state.current}
            />
          );
        })}
        <StatePanel />
      </div>
    </div>
  );
}
