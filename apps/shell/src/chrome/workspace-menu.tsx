import { type ReactNode, useRef, useState } from "react";
import { ConfirmDialog } from "@/components/confirm-dialog";
import {
  AdaptiveMenu,
  AdaptiveMenuContent,
  AdaptiveMenuItem,
  AdaptiveMenuSeparator,
} from "@/components/ui/adaptive-menu";
import { OPEN_OWN_TAB, RAIL, REMOVE } from "~/copy.ts";
import { useWorkspaces } from "~/workspaces/provider.tsx";

/**
 * One workspace's menu (design §2.1, §10), in the design's order. It is one piece for every place that offers it: the
 * rail's tile (right click, Menu key), the phone row's ⋯ and the unreachable panel's ⋯. `children` is the trigger
 * (an `AdaptiveMenuTrigger`); a pending add has nothing to mute, move or remove, so it has no menu.
 *
 * Remove asks first, in a dialog this piece owns, because the menu's own items unmount when it closes.
 */
export function WorkspaceMenu({
  host,
  open,
  onOpenChange,
  anchor,
  restoreFocus,
  children,
}: {
  host: string;
  /** Controlled, for a trigger that isn't a button (a tile opened by right click or the Menu key). */
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  /** Hang the menu from this viewport point (a right click) instead of the trigger. */
  anchor?: { x: number; y: number } | undefined;
  /** Where focus goes when the menu or its confirm closes, when the trigger can't take it. */
  restoreFocus?: () => void;
  children: ReactNode;
}) {
  const { state, actions } = useWorkspaces();
  const [confirming, setConfirming] = useState(false);
  // Set by the Remove item before the menu closes, so the menu doesn't take focus the dialog is about to have.
  const handoff = useRef(false);
  const index = state.workspaces.findIndex((w) => w.host === host);
  const ws = state.workspaces[index];
  if (!ws) return null;

  const first = index === 0;
  const last = index === state.workspaces.length - 1;
  const returnFocus = (e: Event) => {
    if (handoff.current) {
      handoff.current = false;
      e.preventDefault();
    } else if (restoreFocus) {
      e.preventDefault();
      restoreFocus();
    }
  };

  return (
    <>
      <AdaptiveMenu
        title={ws.name}
        {...(open === undefined ? {} : { open })}
        {...(onOpenChange === undefined ? {} : { onOpenChange })}
        anchor={anchor}
      >
        {children}
        <AdaptiveMenuContent side="right" align="start" onCloseAutoFocus={returnFocus}>
          <AdaptiveMenuItem onSelect={() => void actions.setMuted(host, !ws.muted)}>
            {ws.muted ? RAIL.unmute : RAIL.mute}
          </AdaptiveMenuItem>
          <AdaptiveMenuItem onSelect={() => actions.reload(host)}>{RAIL.reload}</AdaptiveMenuItem>
          <AdaptiveMenuItem asChild>
            <a href={ws.origin} target="_blank" rel="noopener noreferrer">
              {OPEN_OWN_TAB}
            </a>
          </AdaptiveMenuItem>
          {first ? null : (
            <AdaptiveMenuItem onSelect={() => void actions.move(host, -1)}>
              {RAIL.moveUp}
            </AdaptiveMenuItem>
          )}
          {last ? null : (
            <AdaptiveMenuItem onSelect={() => void actions.move(host, 1)}>
              {RAIL.moveDown}
            </AdaptiveMenuItem>
          )}
          <AdaptiveMenuSeparator />
          <AdaptiveMenuItem onSelect={() => void actions.signOut(host)}>
            {RAIL.signOut(ws.name)}
          </AdaptiveMenuItem>
          <AdaptiveMenuItem
            opensOverlay
            onSelect={() => {
              handoff.current = true;
              setConfirming(true);
            }}
          >
            {RAIL.remove(ws.name)}
          </AdaptiveMenuItem>
        </AdaptiveMenuContent>
      </AdaptiveMenu>
      <ConfirmDialog
        open={confirming}
        onOpenChange={setConfirming}
        title={REMOVE.title(ws.name)}
        body={REMOVE.body}
        confirmLabel={REMOVE.confirm(ws.name)}
        pendingLabel={REMOVE.pending}
        onConfirm={() => actions.remove(host)}
        {...(restoreFocus
          ? {
              onCloseAutoFocus: (e: Event) => {
                e.preventDefault();
                restoreFocus();
              },
            }
          : {})}
      />
    </>
  );
}
