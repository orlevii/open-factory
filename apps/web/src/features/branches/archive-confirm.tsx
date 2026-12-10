import type { AgentSummary } from "@open-factory/shared";
import { useQuery } from "@tanstack/react-query";
import { useEffect, useSyncExternalStore } from "react";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { agentsListQueryOptions } from "@/features/agents/api";
import { archiveParentConfirm, chipsMore, endConfirm, MAX_CHIPS } from "@/features/branches/copy";

/**
 * The confirm of an archive that would end more than the agent (design §5.3, Q6): a branch's working workers (End),
 * or a parent's live branches and their working workers. Its state is a module store read with `useSyncExternalStore`
 * and set from the async 409, never from props, so it opens for the original agent wherever the asking menu has gone
 * (the pattern of `features/agents/restart-confirm.tsx`).
 */

type Open = {
  ref: string;
  handle: string;
  /** What the title names: the branch's name, or the parent's display name. */
  name: string;
  kind: "branch" | "parent";
  /** Handles, as the server listed them (start order). */
  branches: string[];
  working: string[];
  /** The confirm button: re-posts the archive with `confirm: true`. A failure throws to the dialog. */
  confirm(): Promise<void>;
  /** The plain archive again, for when nothing is working any more (it asks again if something started since). */
  retry(): Promise<void>;
};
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

/** Opens the confirm for the agent. Focus returns to what has it now (the menu's trigger), if it's still there. */
export function showArchiveConfirm(o: Open): void {
  const at = document.activeElement;
  set({ open: true, shown: o, returnTo: at instanceof HTMLElement ? at : null });
}

/** Handles as chips: up to five, then "and N more". */
function Chips({ handles }: { handles: string[] }) {
  const more = handles.length - MAX_CHIPS;
  return (
    <>
      {handles.slice(0, MAX_CHIPS).map((h) => (
        <span
          key={h}
          className="mx-0.5 inline-block rounded-sm bg-muted px-1.5 font-mono text-[0.8125rem] text-foreground"
        >
          @{h}
        </span>
      ))}
      {more > 0 && <span className="mx-0.5 text-muted-foreground">{chipsMore(more)}</span>}
    </>
  );
}

function EndBranchConfirm({
  shown,
  working,
  ...dialog
}: DialogProps & { shown: Open; working: string[] }) {
  return (
    <ConfirmDialog
      {...dialog}
      title={endConfirm.title(shown.name)}
      body={
        <>
          {endConfirm.workingLead(working.length)} <Chips handles={working} />.{" "}
          {endConfirm.workingTail}
        </>
      }
      confirmLabel={endConfirm.action(working.length)}
      pendingLabel="Ending…"
      onConfirm={shown.confirm}
    />
  );
}

function ArchiveParentConfirm({
  shown,
  working,
  ...dialog
}: DialogProps & { shown: Open; working: string[] }) {
  const { branches } = shown;
  return (
    <ConfirmDialog
      {...dialog}
      title={archiveParentConfirm.title(shown.name)}
      body={
        <>
          {archiveParentConfirm.branchesLead(branches.length)} <Chips handles={branches} />.
          {working.length > 0 && (
            <>
              {" "}
              {archiveParentConfirm.workingLead(working.length)} <Chips handles={working} />.{" "}
              {archiveParentConfirm.workingTail}
            </>
          )}
        </>
      }
      confirmLabel={archiveParentConfirm.action(shown.name, branches.length)}
      pendingLabel="Archiving…"
      onConfirm={shown.confirm}
    />
  );
}

type DialogProps = Pick<
  Parameters<typeof ConfirmDialog>[0],
  "open" | "onOpenChange" | "onCloseAutoFocus"
>;

/** Those of `handles` the cached agent list still has working or waiting (what the server counts). Without a list, all. */
const stillWorking = (handles: string[], agents: AgentSummary[] | undefined) =>
  agents
    ? handles.filter((h) => {
        const s = agents.find((a) => a.handle === h)?.status;
        return s === "working" || s === "waiting";
      })
    : handles;

/** Mounted once in the app layout, beside the restart confirm host. */
export function ArchiveConfirmHost() {
  const { open, shown, returnTo } = useSyncExternalStore(subscribe, getState, getState);
  // Read only while a confirm is open; the list is kept current by the socket's status frames.
  const { data: agents } = useQuery({ ...agentsListQueryOptions(), enabled: open && !!shown });
  const working = shown ? stillWorking(shown.working, agents) : [];
  const done = open && shown?.kind === "branch" && working.length === 0;
  useEffect(() => {
    // Nothing is left to lose: close and run the plain End.
    if (!done || !shown) return;
    set({ open: false, shown: undefined, returnTo: null });
    void shown.retry();
  }, [done, shown]);
  if (!shown || done) return null;
  const dialog: DialogProps = {
    open,
    onOpenChange: (o) => set({ ...state, open: o }),
    onCloseAutoFocus: (e) => {
      if (!returnTo?.isConnected) return;
      e.preventDefault();
      returnTo.focus();
    },
  };
  return shown.kind === "branch" ? (
    <EndBranchConfirm shown={shown} working={working} {...dialog} />
  ) : (
    <ArchiveParentConfirm shown={shown} working={working} {...dialog} />
  );
}
