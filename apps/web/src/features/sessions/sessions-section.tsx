import type { AgentSummary, SessionRow } from "@brownie/shared";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { ChevronRight } from "lucide-react";
import { type RefObject, useId, useLayoutEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Isolated, visibleControls } from "@/components/untrusted-text";
import { AgentMenu } from "@/features/agents/agent-menu";
import { restoreAgent } from "@/features/agents/lifecycle";
import { type Hold, useHeldList, useHold } from "@/features/inbox/use-held-list";
import { StatusGlyph, statusLabel } from "@/features/session/status-badge";
import { ago } from "@/features/settings/shared";
import { cn } from "@/lib/utils";
import { sessionsQueryOptions } from "./api";
import { ENDED_NOTICE, SESSIONS_SECTION, shortAgo, shortDay, shortHow } from "./copy";
import { idOf, sessionLabel } from "./label";

/** Live rows shown before "Show N more" (design §6.2). */
export const LIVE_VISIBLE = 5;
/** Archived rows shown, and added by each "Show 10 more" (design §6.3). */
export const ARCHIVED_PAGE = 10;

/** The per-browser, per-parent state of the Archived disclosure. Versioned: a later shape gets a new key. */
const archivedKey = (parentRef: string) => `bwn.sessions.ended.v1:${parentRef}`;
function readOpen(parentRef: string): boolean {
  try {
    return localStorage.getItem(archivedKey(parentRef)) === "1";
  } catch {
    return false;
  }
}
function writeOpen(parentRef: string, open: boolean) {
  try {
    localStorage.setItem(archivedKey(parentRef), open ? "1" : "0");
  } catch {
    // Storage off or full: the group still opens, it just isn't remembered.
  }
}

const keyOf = (r: SessionRow) => r.ref;
// A row the list dropped while it was held stays as it was last read; the next release removes it.
const stay = (r: SessionRow) => r;
const byActivity = (a: SessionRow, b: SessionRow) =>
  b.lastActivityAt.localeCompare(a.lastActivityAt);
const byEnded = (a: SessionRow, b: SessionRow) => (b.endedAt ?? "").localeCompare(a.endedAt ?? "");

/**
 * A "Show N more" ghost button, its label on the row names' edge: pulled back by its 11px of padding and border, or,
 * under live rows (`className`), pushed on past their 18px glyph column (the 12px glyph and its 6px gap).
 */
function ShowMore({
  count,
  onClick,
  className = "-ml-[0.6875rem]",
}: {
  count: number;
  onClick: () => void;
  className?: string;
}) {
  return (
    <Button
      variant="ghost"
      size="sm"
      className={cn("justify-self-start", className)}
      onClick={onClick}
    >
      {SESSIONS_SECTION.showMore(count)}
    </Button>
  );
}

/** One live session: a link to its Chat. Presentational: the row's data comes by props. */
export function LiveSessionRow({ row, parentHandle }: { row: SessionRow; parentHandle: string }) {
  const name = sessionLabel(row);
  const status = statusLabel(row.status, "short").toLowerCase();
  const message = row.latestToMain?.body;
  return (
    <li>
      <Link
        to="/agents/$ref/chat"
        params={{ ref: row.ref }}
        data-session-link={row.ref}
        aria-label={`${name}, ${status}, ${ago(row.lastActivityAt)}: ${
          message ? visibleControls(message) : SESSIONS_SECTION.noMessage(parentHandle)
        }`}
        // A row's ring (DESIGN.md → Rows): inset, inside 6px of padding that the negative margin keeps off the text's x.
        className="-mx-1.5 grid min-h-8 gap-0.5 rounded-md px-1.5 py-1 hover:bg-muted/50 focus-visible:outline-offset-[-2px] pointer-coarse:min-h-12"
      >
        <span className="flex min-w-0 items-center gap-1.5">
          <StatusGlyph status={row.status} />
          <span className="min-w-0 flex-1 truncate font-medium">
            <Isolated>{row.name ?? idOf(row.handle)}</Isolated>
            {row.name !== null && row.nameRepeats && (
              <span className="ml-1.5 font-normal text-muted-foreground">{idOf(row.handle)}</span>
            )}
          </span>
          <time
            dateTime={row.lastActivityAt}
            className="shrink-0 text-muted-foreground tabular-nums"
          >
            {shortAgo(row.lastActivityAt)}
          </time>
        </span>
        <span className="line-clamp-2 pl-[1.125rem] text-[0.8125rem] text-muted-foreground">
          {message ? (
            <>
              “<Isolated>{visibleControls(message)}</Isolated>”
            </>
          ) : (
            SESSIONS_SECTION.noMessage(parentHandle)
          )}
        </span>
      </Link>
    </li>
  );
}

/** The summary `AgentMenu` and `restoreAgent` read, built from a row and its parent: the list returns no more of it. */
function sessionAgent(row: SessionRow, parent: AgentSummary): AgentSummary {
  const name = row.name ?? idOf(row.handle);
  return {
    ref: row.ref,
    handle: row.handle,
    displayName: `${parent.displayName} · ${name}`,
    description: "",
    status: row.status,
    turnOpen: false,
    runtime: parent.runtime,
    harness: parent.harness,
    harnessCapabilities: parent.harnessCapabilities,
    kind: "session",
    chiefOfStaff: false,
    reportsTo: { kind: "agent", ref: parent.ref, handle: parent.handle },
    model: null,
    effort: null,
    reports: 0,
    sessionCount: 0,
    canStartFromMain: false,
    session: {
      name: row.name,
      nameRepeats: row.nameRepeats,
      firstLine: "",
      parentRef: parent.ref,
      startedAt: row.lastActivityAt,
      parentArchived: parent.archivedAt !== null,
      endedHow: row.endedHow === "was_main" ? undefined : row.endedHow,
      endedByName: row.endedByName,
    },
    openTasks: 0,
    avatarVersion: null,
    color: null,
    credential: null,
    projects: [],
    depth: parent.depth + 1,
    archivedAt: row.endedAt ?? null,
    restartPending: false,
    restartWaitingOn: 0,
    restartChanges: [],
    background: { tasks: [], crons: 0 },
    crons: [],
    cronZone: parent.cronZone,
    stopCronsPending: false,
    scheduleCount: 0,
  } satisfies AgentSummary;
}

type RestoreState = "restoring" | "failed" | undefined;

/**
 * One archived session: the name, how it ended, Restore and the menu. Presentational: the group owns the request and
 * says what state it is in. `blocked` is the parent's own archive (Restore is disabled-shaped, with the reason).
 */
export function ArchivedSessionRow({
  row,
  parent,
  state,
  blocked,
  onRestore,
  onLifecycle,
}: {
  row: SessionRow;
  parent: AgentSummary;
  state: RestoreState;
  blocked: boolean;
  onRestore: () => void;
  onLifecycle: () => void;
}) {
  const name = sessionLabel(row);
  const reasonId = useId();
  const restoring = state === "restoring";
  const label = restoring ? SESSIONS_SECTION.restoring : SESSIONS_SECTION.restore;
  return (
    <li className="group/row grid min-h-8 gap-0.5 py-1 pointer-coarse:min-h-12">
      <div className="flex min-w-0 items-center gap-1.5">
        <Link
          to="/agents/$ref/chat"
          params={{ ref: row.ref }}
          // As wide as the name, so its inset ring wraps the name and not the row's empty middle; the padding keeps it off the text.
          className="-mx-1.5 min-w-0 truncate rounded-sm px-1.5 py-0.5 font-medium hover:underline focus-visible:outline-offset-[-2px]"
        >
          <Isolated>{name}</Isolated>
        </Link>
        <Button
          variant="ghost"
          size="sm"
          aria-label={
            restoring ? `Restoring ${visibleControls(name)}…` : `Restore ${visibleControls(name)}`
          }
          aria-disabled={blocked || restoring ? true : undefined}
          aria-describedby={blocked ? reasonId : undefined}
          className="ml-auto pointer-coarse:min-h-10"
          onClick={() => {
            if (!blocked && !restoring) onRestore();
          }}
        >
          {/* Both labels share one cell, so "Restoring…" takes no more room than the button already has. */}
          <span className="grid">
            <span className="col-start-1 row-start-1">{label}</span>
            <span aria-hidden="true" className="invisible col-start-1 row-start-1">
              {restoring ? SESSIONS_SECTION.restore : SESSIONS_SECTION.restoring}
            </span>
          </span>
        </Button>
        <AgentMenu
          agent={sessionAgent(row, parent)}
          context="list"
          onLifecycle={onLifecycle}
          triggerClassName="opacity-0 group-hover/row:opacity-100 focus-visible:opacity-100 data-[state=open]:opacity-100 pointer-coarse:opacity-100"
        />
      </div>
      <p className="text-[0.8125rem] text-muted-foreground">
        {row.endedAt
          ? SESSIONS_SECTION.ended(shortDay(row.endedAt), shortHow(row, parent.handle))
          : null}
      </p>
      {blocked && (
        <p id={reasonId} className="text-[0.8125rem] text-muted-foreground">
          {ENDED_NOTICE.restoreFirst(parent.handle)}
        </p>
      )}
      {state === "failed" && (
        <p role="status" className="text-[0.8125rem] text-muted-foreground">
          {SESSIONS_SECTION.restoreFailed}
        </p>
      )}
    </li>
  );
}

/** "Ended sessions · N": collapsed by default, remembered per parent, ten rows at a time. */
function ArchivedGroup({
  rows,
  parent,
  onPress,
  onMoved,
  toggleRef,
}: {
  /** Newest end first, as the section's hold shows them. */
  rows: readonly SessionRow[];
  parent: AgentSummary;
  onPress: (ref: string, on: boolean) => void;
  /** A Restore or Delete went through: its row is about to leave, taking the focus it had. */
  onMoved: (ref: string) => void;
  toggleRef: RefObject<HTMLButtonElement | null>;
}) {
  const qc = useQueryClient();
  const [open, setOpen] = useState(() => readOpen(parent.ref));
  // The chevron turns only for a pointer click (`detail` is 0 for Enter and Space): the keyboard toggles instantly.
  const [animate, setAnimate] = useState(false);
  const [shownCount, setShownCount] = useState(ARCHIVED_PAGE);
  const [state, setState] = useState<Readonly<Record<string, RestoreState>>>({});
  const shown = rows.slice(0, shownCount);
  const hidden = rows.length - shown.length;
  const blocked = parent.archivedAt !== null;
  const listId = useId();

  const restore = async (row: SessionRow) => {
    onPress(row.ref, true);
    setState((s) => ({ ...s, [row.ref]: "restoring" }));
    const failure = await restoreAgent(sessionAgent(row, parent), qc, { inline: true });
    if (failure) onPress(row.ref, false);
    setState((s) => ({ ...s, [row.ref]: failure ? "failed" : undefined }));
    if (!failure) onMoved(row.ref);
  };

  return (
    <div className="grid gap-1">
      <button
        ref={toggleRef}
        type="button"
        aria-expanded={open}
        aria-controls={open ? listId : undefined}
        onClick={(e) => {
          setAnimate(e.detail > 0);
          writeOpen(parent.ref, !open);
          setOpen(!open);
        }}
        className="-ml-1 flex min-h-8 items-center gap-1 rounded-md px-1 text-left text-muted-foreground outline-none hover:bg-muted/50 focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:min-h-12"
      >
        <ChevronRight
          aria-hidden="true"
          className={cn(
            "size-4",
            animate &&
              "transition-transform duration-150 ease-(--ease-out) motion-reduce:transition-none",
            open && "rotate-90",
          )}
        />
        {SESSIONS_SECTION.archived(rows.length)}
      </button>
      {open && (
        <>
          <ul id={listId} className="grid gap-1">
            {shown.map((r) => (
              <ArchivedSessionRow
                key={r.ref}
                row={r}
                parent={parent}
                state={state[r.ref]}
                blocked={blocked}
                onRestore={() => void restore(r)}
                onLifecycle={() => {
                  onPress(r.ref, true);
                  onMoved(r.ref);
                }}
              />
            ))}
          </ul>
          {hidden > 0 && (
            <ShowMore
              count={Math.min(ARCHIVED_PAGE, hidden)}
              onClick={() => setShownCount(shownCount + ARCHIVED_PAGE)}
            />
          )}
        </>
      )}
    </div>
  );
}

/**
 * A parent's sessions in Agent details (design §6): live by latest activity, then the archived count. It exists only
 * when the parent has a session (no empty state) and is not a Chief of Staff, so a parent with none fetches nothing.
 */
export function SessionsSection({ agent }: { agent: AgentSummary }) {
  // No sessions UI for a Chief of Staff (CPO ruling), whatever its count: its ended conversations are kept elsewhere.
  if (agent.chiefOfStaff || agent.sessionCount <= 0) return null;
  return <SessionsBody agent={agent} />;
}

function Title({ children }: { children: string }) {
  return <h3 className="text-xs font-medium text-muted-foreground">{children}</h3>;
}

function SessionsBody({ agent }: { agent: AgentSummary }) {
  const q = useQuery(sessionsQueryOptions(agent.ref));
  // One hold for the whole section (S8): while the pointer or focus is anywhere in it, neither list moves.
  const hold = useHold();
  // A retry puts the query back to fetching: the line stays, its button held and busy (it keeps focus; a disabled
  // one would drop it), until the answer comes (as B4's FirstMessagePanel).
  const [retrying, setRetrying] = useState(false);
  return (
    <section
      className="grid gap-2 border-b border-border px-4 py-3 text-[0.8125rem] leading-[1.125rem]"
      {...hold.handlers}
    >
      {q.data ? (
        <Loaded
          live={q.data.live}
          archived={q.data.archived}
          parent={agent}
          hold={hold}
          readFailed={q.isError && !q.isFetching}
        />
      ) : (
        <>
          <Title>{SESSIONS_SECTION.title(0)}</Title>
          {q.isError || retrying ? (
            <p className="flex flex-wrap items-center gap-x-1 text-muted-foreground">
              {SESSIONS_SECTION.loadFailed}{" "}
              <Button
                variant="ghost"
                size="sm"
                aria-disabled={retrying || undefined}
                aria-busy={retrying || undefined}
                onClick={() => {
                  if (retrying) return;
                  setRetrying(true);
                  void q.refetch().finally(() => setRetrying(false));
                }}
              >
                {SESSIONS_SECTION.retry}
              </Button>
            </p>
          ) : (
            <p data-testid="sessions-loading" className="min-h-4.5 text-muted-foreground" />
          )}
        </>
      )}
    </section>
  );
}

function Loaded({
  live,
  archived,
  parent,
  hold,
  readFailed,
}: {
  live: readonly SessionRow[];
  archived: readonly SessionRow[];
  parent: AgentSummary;
  hold: Hold;
  /** The read that would move the row failed: no focus is left to place. */
  readFailed: boolean;
}) {
  const parentHandle = parent.handle;
  // Refs whose Restore the person pressed: they skip the hold in both lists.
  const [pressed, setPressed] = useState<ReadonlySet<string>>(() => new Set());
  const press = (ref: string, on: boolean) =>
    setPressed((p) => {
      if (p.has(ref) === on) return p;
      const next = new Set(p);
      if (on) next.add(ref);
      else next.delete(ref);
      return next;
    });
  // Derived while rendering; the section's hold keeps the order still while the pointer or focus is inside it.
  const { rows } = useHeldList(live.toSorted(byActivity), keyOf, stay, undefined, pressed, hold);
  // A Restore or Delete the person pressed leaves the group at once, held or not (the one exception to the hold).
  const ended = useHeldList(archived.toSorted(byEnded), keyOf, stay, undefined, pressed, hold).rows;
  const [expanded, setExpanded] = useState(false);
  const shown = expanded ? rows : rows.slice(0, LIVE_VISIBLE);
  const hidden = rows.length - shown.length;

  // A restored (or deleted) row leaves with the focus it had: it goes to the session's live row once the read that
  // moves it is in, else (a row the live list doesn't show) to the Archived disclosure, never to the page. Only
  // while focus is still where the row left it (the body, or inside the section): a person who moved on, or a read
  // that failed, drops it, so it never fires on some later read. An open menu or dialog is waited out.
  const [focusTo, setFocusTo] = useState<string | null>(null);
  const listRef = useRef<HTMLUListElement>(null);
  const toggleRef = useRef<HTMLButtonElement>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: tried again on each render of the rows it looks in
  useLayoutEffect(() => {
    if (focusTo === null) return;
    if (readFailed) return setFocusTo(null);
    const at = document.activeElement;
    if (at && at !== document.body) {
      const root = (listRef.current ?? toggleRef.current)?.closest("section");
      if (at.closest('[role="menu"],[role="dialog"],[role="alertdialog"]')) return;
      if (!root?.contains(at)) return setFocusTo(null);
    }
    const link = [
      ...(listRef.current?.querySelectorAll<HTMLElement>("[data-session-link]") ?? []),
    ].find((el) => el.dataset.sessionLink === focusTo);
    if (link) link.focus();
    else if (archived.some((r) => r.ref === focusTo)) return;
    else toggleRef.current?.focus();
    setFocusTo(null);
  }, [focusTo, rows, archived, readFailed]);

  return (
    <>
      {/* The count is the rows shown: a held list's, while the section holds. */}
      <Title>{SESSIONS_SECTION.title(rows.length)}</Title>
      {rows.length > 0 && (
        <ul ref={listRef} className="grid gap-1">
          {shown.map((r) => (
            <LiveSessionRow key={r.ref} row={r} parentHandle={parentHandle} />
          ))}
        </ul>
      )}
      {hidden > 0 && (
        <ShowMore count={hidden} onClick={() => setExpanded(true)} className="ml-[0.4375rem]" />
      )}
      {ended.length > 0 && (
        <ArchivedGroup
          rows={ended}
          parent={parent}
          onPress={press}
          onMoved={setFocusTo}
          toggleRef={toggleRef}
        />
      )}
    </>
  );
}
