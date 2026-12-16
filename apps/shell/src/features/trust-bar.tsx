import { Button } from "@/components/ui/button";
import { TRUST_BAR } from "~/copy.ts";
import { findWorkspace, useWorkspaces } from "~/workspaces/provider.tsx";

/**
 * The 40px bar over the current workspace's frame (design §4.3) while it is a pending add being signed in to, or
 * signed out. The name and the address come from the stored (or pending) record, never from a message: the page in
 * the frame can't dress up as another server. A sign-in popup replaces the line with "Waiting…" or the blocked line.
 */
export function TrustBar() {
  const { state, actions } = useWorkspaces();
  const host = state.current;
  const ws = host === null ? undefined : findWorkspace(state, host);
  const status = host === null ? undefined : state.status[host];
  if (host === null || !ws || (status !== "pending-add" && status !== "signed-out")) return null;

  const waiting = state.waitingForPopup[host] === true;
  const blocked = state.popupBlocked[host] === true;
  const address = ws.origin.replace(/^https:\/\//, "");

  let line: React.ReactNode;
  let action: React.ReactNode = null;
  if (waiting) {
    line = <span role="status">{TRUST_BAR.waiting}</span>;
    action = (
      <Button type="button" variant="ghost" size="sm" onClick={() => actions.cancelPopup(host)}>
        {TRUST_BAR.cancel}
      </Button>
    );
  } else if (blocked) {
    line = <span role="alert">{TRUST_BAR.blocked}</span>;
    action = (
      <Button type="button" variant="ghost" size="sm" onClick={() => actions.retryPopup(host)}>
        {TRUST_BAR.tryAgain}
      </Button>
    );
  } else {
    line = (
      <>
        <span className="truncate font-medium">
          {status === "pending-add" ? TRUST_BAR.signingIn(ws.name) : TRUST_BAR.signedOut(ws.name)}
        </span>
        <span aria-hidden="true" className="text-muted-foreground">
          ·
        </span>
        <span className="truncate font-mono text-[13px] text-muted-foreground">{address}</span>
      </>
    );
    if (status === "pending-add") {
      action = (
        <Button type="button" variant="ghost" size="sm" onClick={() => actions.cancelPending()}>
          {TRUST_BAR.cancel}
        </Button>
      );
    }
  }

  return (
    <section
      aria-label={address}
      className="flex min-h-10 shrink-0 items-center gap-2 border-b border-border bg-background px-3 py-1 text-sm"
    >
      <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-2 sm:flex-nowrap">
        {line}
      </div>
      {action}
    </section>
  );
}
