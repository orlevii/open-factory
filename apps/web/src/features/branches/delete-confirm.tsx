import type { AgentSummary } from "@open-factory/shared";
import { useQueryClient } from "@tanstack/react-query";
import { useRouter } from "@tanstack/react-router";
import { useSyncExternalStore } from "react";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { notify } from "@/components/ui/toaster";
import { deleteBranch } from "@/features/agents/api";
import { useHandle } from "@/features/agents/use-agent-index";
import { DELETE_BRANCH } from "./copy";

/**
 * The confirm of Delete branch… (design §5.5): an archived branch's conversation is deleted for good. Its state is a
 * module store set from the menu, which is gone by the time the request answers (the pattern of `archive-confirm.tsx`).
 */

type Open = { ref: string; name: string; parentRef: string };
type State = { open: boolean; shown: Open | undefined; returnTo: HTMLElement | null };

let state: State = { open: false, shown: undefined, returnTo: null };
const listeners = new Set<() => void>();
const set = (next: State) => {
  state = next;
  for (const l of listeners) l();
};
const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => void listeners.delete(l);
};
const getState = () => state;

/** Opens the confirm for the branch. Focus returns to what has it now (the menu's trigger), if it's still there. */
export function showDeleteConfirm(
  agent: Pick<AgentSummary, "ref" | "displayName"> & {
    branch?: { name: string | null; parentRef: string };
  },
): void {
  if (!agent.branch) return;
  const at = document.activeElement;
  set({
    open: true,
    shown: {
      ref: agent.ref,
      name: agent.branch.name ?? agent.displayName,
      parentRef: agent.branch.parentRef,
    },
    returnTo: at instanceof HTMLElement ? at : null,
  });
}

/** Mounted once in the app layout, beside the archive confirm host. */
export function DeleteConfirmHost() {
  const { open, shown, returnTo } = useSyncExternalStore(subscribe, getState, getState);
  const qc = useQueryClient();
  const router = useRouter();
  const parentHandle = useHandle(shown?.parentRef ?? "");
  if (!shown) return null;
  async function confirm(target: Open) {
    await deleteBranch(target.ref);
    // To the parent first: the branch's own page would refetch a 404 once its caches are gone.
    await router.navigate({ to: "/agents/$ref/chat", params: { ref: target.parentRef } });
    qc.setQueriesData<AgentSummary[]>({ queryKey: ["agents"] }, (list) =>
      Array.isArray(list) ? list.filter((a) => a.ref !== target.ref) : list,
    );
    qc.removeQueries({ queryKey: ["agent", target.ref] });
    void qc.invalidateQueries({ queryKey: ["agents"] });
    notify({ text: DELETE_BRANCH.toast(target.name) });
  }
  return (
    <ConfirmDialog
      open={open}
      onOpenChange={(o) => set({ ...state, open: o })}
      title={DELETE_BRANCH.title(shown.name)}
      body={DELETE_BRANCH.body(parentHandle)}
      confirmLabel={DELETE_BRANCH.action}
      pendingLabel={DELETE_BRANCH.pending}
      onConfirm={() => confirm(shown)}
      onCloseAutoFocus={(e) => {
        // Deleted: the trigger went with the page; otherwise (Cancel) focus goes back to it.
        if (!returnTo?.isConnected) return;
        e.preventDefault();
        returnTo.focus();
      }}
    />
  );
}
