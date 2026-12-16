import { ChevronsUpDown } from "lucide-react";
import { APP_NAME, RAIL } from "~/copy.ts";
import { coversFrame } from "~/features/states/state-panel.tsx";
import { findWorkspace, useWorkspaces } from "~/workspaces/provider.tsx";
import { WorkspaceIcon } from "./workspace-icon.tsx";

/**
 * Whether the 48px phone header is drawn, and for which workspace (design §3.4): `null` for none, `{ host: null }` for the
 * app's own "Brownie". The header stands in for the server's team row wherever there is no server sidebar to host it:
 *
 * - a shell page (Add a server, not found): "Brownie". First run (`/` with nothing stored) draws none (§5: the
 *   wordmark is the top), and `/` with workspaces is only a redirect.
 * - the current workspace when its frame is covered by a state panel (unreachable, too old, not allowed, needs a newer
 *   app), or signed out (its sign-in page has no switcher, and without this the person is stuck).
 * - never over a live frame (the server's own team row hosts the switcher), and never over a pending add (the trust
 *   bar's Cancel is its way out and nothing is stored to switch from).
 */
export function usePhoneHeader(pathname: string): { host: string | null } | null {
  const { state } = useWorkspaces();
  if (state.current === null) {
    return pathname === "/" ? null : { host: null };
  }
  const status = state.status[state.current];
  if (coversFrame(status) || status === "signed-out") return { host: state.current };
  return null;
}

/**
 * The 48px header: the workspace's icon and name (or "Brownie") and, when there is anything to switch to, the chevron
 * that opens the switcher drawer. It adds the top safe-area inset above its 48px (the installed app's status bar).
 * Phone only: the rail is the switcher from 768px.
 */
export function PhoneHeader({ host }: { host: string | null }) {
  const { state, actions } = useWorkspaces();
  const ws = host === null ? undefined : findWorkspace(state, host);
  const name = ws?.name ?? APP_NAME;
  const content = (
    <>
      {ws ? <WorkspaceIcon iconUrl={ws.iconUrl} className="size-7" /> : null}
      <span className="min-w-0 truncate font-heading text-[0.9375rem] font-semibold">{name}</span>
    </>
  );
  return (
    // 48px with its rule (border-box, as apps/web's PageHeader), plus the top inset above the row.
    <header className="h-[calc(3rem+env(safe-area-inset-top,0px))] shrink-0 border-b bg-background pt-[env(safe-area-inset-top,0px)] md:hidden">
      {state.workspaces.length === 0 ? (
        <div className="flex h-full items-center gap-2 px-4">{content}</div>
      ) : (
        <button
          type="button"
          aria-haspopup="dialog"
          aria-label={`${name}, ${RAIL.label}`}
          onClick={() => actions.setSwitcherOpen(true)}
          className="flex h-full w-full items-center gap-2 px-4 text-left outline-offset-[-2px]"
        >
          {content}
          <ChevronsUpDown
            aria-hidden="true"
            className="ml-auto size-4 shrink-0 text-muted-foreground"
          />
        </button>
      )}
    </header>
  );
}
