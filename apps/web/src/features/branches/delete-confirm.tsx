import { type AgentSummary, normaliseRef } from "@open-factory/shared";
import { useQueryClient } from "@tanstack/react-query";
import { useRouter } from "@tanstack/react-router";
import { useSyncExternalStore } from "react";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { notify } from "@/components/ui/toaster";
import { deleteBranch } from "@/features/agents/api";
import { useHandle } from "@/features/agents/use-agent-index";
import { branchesQueryKey } from "./api";
import { DELETE_BRANCH } from "./copy";

/**
 * The confirm of Delete branch… (design §5.5): an archived branch's conversation is deleted for good. Its state is a
 * module store set from the menu, which is gone by the time the request answers (the pattern of `archive-confirm.tsx`).
 */

/** The agent routes keyed by `$ref` (`/_app/agents/$ref…` and its `$ref_` siblings). */
const AGENT_ROUTE = /\/agents\/\$ref_?(\/|$)/;

type Open = { ref: string; name: string; parentRef: string; onDeleted?: () => void };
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

/** Opens the confirm for the branch. Focus returns to what has it now (the menu's trigger), if it's still there.
 *  `onDeleted` runs once the branch is gone (a list that holds its rows lets the deleted one leave). */
export function showDeleteConfirm(
  agent: Pick<AgentSummary, "ref" | "displayName"> & {
    branch?: { name: string | null; parentRef: string };
  },
  { onDeleted }: { onDeleted?: () => void } = {},
): void {
  if (!agent.branch) return;
  const at = document.activeElement;
  set({
    open: true,
    shown: {
      ref: agent.ref,
      name: agent.branch.name ?? agent.displayName,
      parentRef: agent.branch.parentRef,
      onDeleted,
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
    // From the branch's own page, to the parent first: it would refetch a 404 once its caches are gone. A reader
    // anywhere else (the parent's Branches section) stays where they are.
    // The router's matches, with the ref as the agent routes read it (a URL in another case is the same agent).
    // The Inbox's selected chat (`/inbox?item=…`) is left as it is: its item id doesn't name the agent.
    const onOwnPage = router.state.matches.some((m) => {
      if (!AGENT_ROUTE.test(m.routeId)) return false;
      const ref = (m.params as { ref?: string }).ref;
      return ref !== undefined && (normaliseRef(ref) ?? ref) === target.ref;
    });
    if (onOwnPage)
      await router.navigate({ to: "/agents/$ref/chat", params: { ref: target.parentRef } });
    qc.setQueriesData<AgentSummary[]>({ queryKey: ["agents"] }, (list) =>
      Array.isArray(list) ? list.filter((a) => a.ref !== target.ref) : list,
    );
    qc.removeQueries({ queryKey: ["agent", target.ref] });
    void qc.invalidateQueries({ queryKey: ["agents"] });
    // The parent's Branches section lists it among the archived.
    void qc.invalidateQueries({ queryKey: branchesQueryKey(target.parentRef) });
    target.onDeleted?.();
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
