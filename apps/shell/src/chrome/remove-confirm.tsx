import { createContext, type ReactNode, use, useRef, useState } from "react";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { REMOVE } from "~/copy.ts";
import { useWorkspaces } from "~/workspaces/provider.tsx";
import { focusFrame, focusWorkspaceArea } from "./focus.ts";

type Ask = (ws: { host: string; name: string }, restoreFocus?: () => void) => void;

const RemoveConfirmContext = createContext<Ask>(() => {});

/** Asks to remove a workspace: opens the one confirm (`RemoveConfirmProvider`) that outlives the workspace's row. */
export const useRemoveConfirm = () => use(RemoveConfirmContext);

/**
 * The Remove confirm (design §10). It lives above the rail and the drawer, not in the workspace's menu: removing
 * takes the workspace out of the list at once, and its tile and row (and anything they own) unmount with it, which
 * would close the dialog before the work finished. The name is kept here for the same reason.
 */
export function RemoveConfirmProvider({ children }: { children: ReactNode }) {
  const { state, actions } = useWorkspaces();
  const [target, setTarget] = useState<{ host: string; name: string } | null>(null);
  const [open, setOpen] = useState(false);
  const restore = useRef<(() => void) | undefined>(undefined);
  const removed = useRef(false);
  const current = useRef(state.current);
  current.current = state.current;

  const ask: Ask = (ws, restoreFocus) => {
    setTarget(ws);
    restore.current = restoreFocus;
    removed.current = false;
    setOpen(true);
  };

  return (
    <RemoveConfirmContext value={ask}>
      {children}
      {target === null ? null : (
        <ConfirmDialog
          open={open}
          onOpenChange={setOpen}
          title={REMOVE.title(target.name)}
          body={REMOVE.body}
          confirmLabel={REMOVE.confirm(target.name)}
          pendingLabel={REMOVE.pending}
          tone="default"
          onConfirm={async () => {
            await actions.remove(target.host);
            removed.current = true;
          }}
          onCloseAutoFocus={(e) => {
            // Cancelled: back to the tile it was asked from (a row's ⋯ has the dialog's own return). Removed: that
            // is gone, so the workspace now shown (its frame, or the frames area when a panel covers it or none is left).
            if (!removed.current) {
              if (!restore.current) return;
              e.preventDefault();
              restore.current();
              return;
            }
            e.preventDefault();
            if (!focusFrame(current.current)) focusWorkspaceArea();
          }}
        />
      )}
    </RemoveConfirmContext>
  );
}
