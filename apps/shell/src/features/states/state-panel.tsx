import { MoreHorizontal } from "lucide-react";
import { type ReactNode, useEffect, useState, useSyncExternalStore } from "react";
import { AdaptiveMenuTrigger } from "@/components/ui/adaptive-menu";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { WorkspaceMenu } from "~/chrome/workspace-menu.tsx";
import { ADD, OPEN_OWN_TAB, RAIL, STATES } from "~/copy.ts";
import { findWorkspace, useWorkspaces } from "~/workspaces/provider.tsx";

const subscribeOnline = (onChange: () => void) => {
  window.addEventListener("online", onChange);
  window.addEventListener("offline", onChange);
  return () => {
    window.removeEventListener("online", onChange);
    window.removeEventListener("offline", onChange);
  };
};
const isOnline = () => navigator.onLine;

/** The failure states that cover the frame area. `ready`, `loading`, `signed-out` and `pending-add` leave it alone. */
export function coversFrame(status: string | undefined): boolean {
  return (
    status === "unreachable" ||
    status === "too-old" ||
    status === "not-allowed" ||
    status === "needs-newer-app"
  );
}

function Panel({ line, second, children }: { line: string; second: string; children: ReactNode }) {
  return (
    // An alert: the panel replaces the frame, so a screen reader announces the state as it appears.
    <div role="alert" className="absolute inset-0 z-10 grid place-items-center bg-background px-4">
      <div className="grid w-full max-w-md justify-items-center gap-1 text-center">
        <h2 className="text-[0.9375rem] leading-6 font-semibold text-balance">{line}</h2>
        <p className="text-[0.8125rem] leading-5 text-balance text-muted-foreground">{second}</p>
        <div className="mt-4 flex flex-wrap justify-center gap-2">{children}</div>
      </div>
    </div>
  );
}

/**
 * The state panel for the current workspace (design §6), drawn over its frame area. Only a failure covers the frame:
 * a frame that loaded and whose server answers 5xx is the server's own page, and the shell never paints over it.
 */
export function StatePanel() {
  const { state, actions } = useWorkspaces();
  const host = state.current;
  const ws = host === null ? undefined : findWorkspace(state, host);
  const status = host === null ? undefined : state.status[host];
  const online = useSyncExternalStore(subscribeOnline, isOnline, () => true);
  const [trying, setTrying] = useState(false);

  // A stored contract range says "too old" without the server's version: ask once, for the panel to name it.
  const needsVersion =
    host !== null && status === "too-old" && state.serverVersion[host] === undefined;
  const { recheck } = actions;
  useEffect(() => {
    if (needsVersion && host !== null) void recheck(host);
  }, [needsVersion, host, recheck]);

  if (host === null || !ws || !coversFrame(status)) return null;

  const check = async () => {
    setTrying(true);
    try {
      await actions.recheck(host);
    } finally {
      setTrying(false);
    }
  };
  const ownTab = (primary: boolean) => (
    <Button variant={primary ? "default" : "outline"} asChild>
      <a href={ws.origin} target="_blank" rel="noopener noreferrer">
        {OPEN_OWN_TAB}
      </a>
    </Button>
  );
  const checkAgain = (
    <Button
      type="button"
      variant="outline"
      aria-disabled={trying}
      aria-busy={trying}
      onClick={() => {
        if (!trying) void check();
      }}
    >
      {trying ? (
        <>
          <Spinner /> {STATES.trying}
        </>
      ) : (
        STATES.checkAgain
      )}
    </Button>
  );

  switch (status) {
    case "unreachable":
      return (
        <Panel
          line={STATES.unreachable.line(ws.name)}
          second={online ? STATES.unreachable.second(ws.host) : STATES.offline.second}
        >
          <Button
            type="button"
            aria-disabled={trying}
            aria-busy={trying}
            onClick={() => {
              if (!trying) void check();
            }}
          >
            {trying ? (
              <>
                <Spinner /> {STATES.trying}
              </>
            ) : (
              ADD.tryAgain
            )}
          </Button>
          {ownTab(false)}
          {/* The same menu as the rail's; a pending add has none (nothing is stored to remove). */}
          <WorkspaceMenu host={host}>
            <AdaptiveMenuTrigger asChild>
              <Button type="button" variant="outline" size="icon" aria-label={RAIL.moreActions}>
                <MoreHorizontal aria-hidden="true" />
              </Button>
            </AdaptiveMenuTrigger>
          </WorkspaceMenu>
        </Panel>
      );
    case "too-old":
      return (
        <Panel
          line={STATES.tooOld.line}
          second={STATES.tooOld.second(ws.name, state.serverVersion[host])}
        >
          {ownTab(true)}
          {checkAgain}
        </Panel>
      );
    case "not-allowed":
      return (
        <Panel line={STATES.notAllowed.line(ws.name)} second={STATES.notAllowed.second}>
          {ownTab(true)}
          {checkAgain}
        </Panel>
      );
    default:
      return (
        <Panel line={STATES.needsNewerApp.line} second={STATES.needsNewerApp.second}>
          <Button type="button" onClick={() => window.location.reload()}>
            {STATES.reload}
          </Button>
        </Panel>
      );
  }
}
