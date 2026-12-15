import type { AgentSummary } from "@brownie/shared";
import { useQuery } from "@tanstack/react-query";
import { Fragment, useEffect, useMemo, useSyncExternalStore } from "react";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { HandleMention } from "@/components/mention/mention";
import { agentsListQueryOptions } from "@/features/agents/api";
import {
  archiveParentConfirm,
  chipsMore,
  endConfirm,
  MAX_CHIPS,
  workerSessions,
} from "@/features/sessions/copy";
import { hasRestoreClaim } from "@/features/sessions/restore-focus";

/**
 * The confirm of an archive that would end more than the agent (design §5.3, Q6): a session's working workers (End),
 * or a parent's live sessions and their working workers. Its state is a module store read with `useSyncExternalStore`
 * and set from the async 409, never from props, so it opens for the original agent wherever the asking menu has gone
 * (the pattern of `features/agents/restart-confirm.tsx`).
 */

type Open = {
  ref: string;
  handle: string;
  /** What the title names: the session's name, or the parent's display name. */
  name: string;
  kind: "session" | "parent";
  /** Handles, as the server listed them (start order). */
  sessions: string[];
  working: string[];
  /** The confirm button: re-posts the archive with `confirm: true`. A failure throws to the dialog. */
  confirm(): Promise<void>;
  /** The plain archive again, for when nothing is working any more (it asks again if something started since). */
  retry(): Promise<void>;
  /** The lists are straight from the server: show them as they are (the cache may lag them). Once per open. */
  fresh?: boolean;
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

/** What the confirm's chips need from the cached agent list: a handle's ref (for its chip) and whom it reports to. */
type Lookup = {
  refOf(handle: string): string | undefined;
  reportsTo(handle: string): string | undefined;
};

/**
 * Handles as Mention chips, comma-separated: up to five, then " and N more" (design §5.3). Following a chip's link
 * closes the dialog, so the page it opens isn't left under it.
 */
function Chips({
  handles,
  lookup,
  onFollow,
}: {
  handles: string[];
  lookup: Lookup;
  onFollow(): void;
}) {
  const shown = handles.slice(0, MAX_CHIPS);
  const more = handles.length - shown.length;
  return (
    // A link's own click (mouse or Enter): the dialog closes as the route changes.
    <span
      data-confirm-chips
      // A chip never breaks inside its handle ("@of-" / "cpo-roadmap"): the line breaks between chips.
      className="[&_[data-handle]]:whitespace-nowrap"
      onClickCapture={(e) => {
        // A modified or non-primary click opens elsewhere and leaves this page: the confirm stays.
        if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
        if (e.target instanceof Element && e.target.closest("a[href]")) onFollow();
      }}
    >
      {shown.map((h, i) => (
        <Fragment key={h}>
          {i > 0 && ", "}
          <HandleMention principalRef={lookup.refOf(h)} handle={h} />
        </Fragment>
      ))}
      {more > 0 && ` ${chipsMore(more)}`}
    </span>
  );
}

type BodyProps = DialogProps & { shown: Open; working: string[]; lookup: Lookup };

function EndSessionConfirm({ shown, working, lookup, ...dialog }: BodyProps) {
  const follow = () => dialog.onOpenChange(false);
  return (
    <ConfirmDialog
      {...dialog}
      title={endConfirm.title(shown.name)}
      body={
        <>
          {endConfirm.workingLead(working.length)}{" "}
          <Chips handles={working} lookup={lookup} onFollow={follow} />.{" "}
          {endConfirm.workingTail(working.length)}
        </>
      }
      confirmLabel={endConfirm.action(working.length)}
      pendingLabel="Ending…"
      onConfirm={shown.confirm}
    />
  );
}

function ArchiveParentConfirm({ shown, working, lookup, ...dialog }: BodyProps) {
  const { sessions } = shown;
  const follow = () => dialog.onOpenChange(false);
  const owners = workerSessions(working, sessions, lookup.reportsTo);
  return (
    <ConfirmDialog
      {...dialog}
      title={archiveParentConfirm.title(shown.name)}
      body={
        <>
          {archiveParentConfirm.sessionsLead(sessions.length)}{" "}
          <Chips handles={sessions} lookup={lookup} onFollow={follow} />
          {archiveParentConfirm.sessionsTail(sessions.length)}
          {working.length > 0 && (
            <>
              {" "}
              {archiveParentConfirm.workingLead(working.length, owners)}{" "}
              <Chips handles={working} lookup={lookup} onFollow={follow} />.{" "}
              {archiveParentConfirm.workingTail(working.length)}
            </>
          )}
        </>
      }
      confirmLabel={archiveParentConfirm.action(shown.name, sessions.length)}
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
  const working = shown ? (shown.fresh ? shown.working : stillWorking(shown.working, agents)) : [];
  const lookup = useMemo<Lookup>(() => {
    const byHandle = new Map((agents ?? []).map((a) => [a.handle, a]));
    return {
      refOf: (h) => byHandle.get(h)?.ref,
      reportsTo: (h) => byHandle.get(h)?.reportsTo.handle,
    };
  }, [agents]);
  const done = open && shown?.kind === "session" && working.length === 0;
  useEffect(() => {
    // Nothing is left to lose: close and run the plain End.
    if (!done || !shown) return;
    set({ open: false, shown: undefined, returnTo: null });
    void shown.retry();
  }, [done, shown]);
  if (!shown || done) return null;
  const dialog: DialogProps = {
    open,
    // A confirm that asked again replaced `shown`: the old dialog's close must not close the new one.
    onOpenChange: (o) => state.shown === shown && set({ ...state, open: o }),
    onCloseAutoFocus: (e) => {
      // The ended session's Restore button takes focus when its notice mounts; don't take it back to the trigger.
      if (hasRestoreClaim(shown.ref)) return e.preventDefault();
      if (!returnTo?.isConnected) return;
      e.preventDefault();
      returnTo.focus();
    },
  };
  return shown.kind === "session" ? (
    <EndSessionConfirm shown={shown} working={working} lookup={lookup} {...dialog} />
  ) : (
    <ArchiveParentConfirm shown={shown} working={working} lookup={lookup} {...dialog} />
  );
}
