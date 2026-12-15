import type { AgentStatus, SessionRow } from "@brownie/shared";
import { Link } from "@tanstack/react-router";
import { MoreHorizontal } from "lucide-react";
import { type ReactNode, useRef } from "react";
import {
  AdaptiveMenu,
  AdaptiveMenuContent,
  AdaptiveMenuItem,
  AdaptiveMenuTrigger,
} from "@/components/ui/adaptive-menu";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { Isolated, visibleControls } from "@/components/untrusted-text";
import { formatModified } from "@/features/files/format";
import { StatusGlyph, statusLabel } from "@/features/session/status-badge";
import { cn } from "@/lib/utils";
import {
  DELETE_SESSION,
  ENDED_NOTICE,
  SESSIONS_PAGE,
  SESSIONS_SECTION,
  shortAgo,
  shortDay,
  shortHow,
} from "./copy";
import { showDeleteConfirm } from "./delete-confirm";
import { idOf, sessionLabel } from "./label";
import type { RestoreState } from "./restore-state";

/** A row's box: the Inbox's two-line grid (mark slot, text, then the time and actions), 56px, 64px on touch. */
const ROW =
  "group/row relative grid min-h-14 grid-cols-[0.75rem_minmax(7.5rem,1fr)_auto] items-center gap-x-2 border-b border-border px-2 py-2 pointer-coarse:min-h-16 hover:bg-muted/50";
/** The name's link stretches over the row (`::after`); Restore and ⋯ sit above it (S6: never a link around buttons). */
const STRETCH =
  "after:absolute after:inset-0 after:content-[''] focus-visible:outline-transparent focus-visible:after:outline-2 focus-visible:after:-outline-offset-2 focus-visible:after:outline-ring";

/** The mark: Ended and idle rows draw none, but the slot is always there (M8). */
function Mark({ status }: { status?: AgentStatus | undefined }) {
  if (
    status === undefined ||
    status === "idle" ||
    status === "hibernated" ||
    status === "terminated"
  )
    return <span aria-hidden="true" className="size-3 shrink-0" />;
  return <StatusGlyph status={status} />;
}

/** The status word of line two: the existing short words, hibernated as "Idle" (M9). */
const statusWord = (s: AgentStatus) => (s === "hibernated" ? "Idle" : statusLabel(s, "short"));

/** A first line in curly quotes, or the line that says there is none. Controls show as tokens; the server cut it. */
function Quote({ firstLine }: { firstLine: string }) {
  if (firstLine === "") return <>{SESSIONS_PAGE.noFirstMessage}</>;
  return (
    <>
      “<Isolated>{visibleControls(firstLine)}</Isolated>”
    </>
  );
}

function Sep() {
  return <> · </>;
}

function Name({ row, to }: { row: SessionRow; to: ReactNode }) {
  return (
    <>
      <span className="min-w-0 truncate font-medium">{to}</span>
      {row.name !== null && row.nameRepeats && (
        <span className="shrink-0 text-muted-foreground">{idOf(row.handle)}</span>
      )}
    </>
  );
}

function Line1({ row, className }: { row: SessionRow; className?: string }) {
  return (
    <p className={cn("flex min-w-0 items-baseline gap-1.5", className)}>
      <Name
        row={row}
        to={
          <Link
            to="/agents/$ref/chat"
            params={{ ref: row.ref }}
            data-session-link={row.ref}
            className={STRETCH}
          >
            <Isolated>{row.name ?? idOf(row.handle)}</Isolated>
            {/* The id drawn beside the name is part of the link's name too, so two "pricing" rows differ. */}
            {row.name !== null && row.nameRepeats && (
              <span className="sr-only"> · {idOf(row.handle)}</span>
            )}
          </Link>
        }
      />
    </p>
  );
}

// One line on a wide screen; two (wrapped) at phone width, whatever the pointer (N5).
const LINE2 =
  "min-w-0 truncate text-[0.8125rem] text-muted-foreground max-sm:line-clamp-2 max-sm:whitespace-normal max-sm:break-words";

/** Phone width, an ended row's lines under the first span the text and the actions' columns. */
const PHONE_FULL = "max-sm:col-span-2 max-sm:col-start-2";

const Time = ({ iso }: { iso: string }) => (
  <time dateTime={iso} className="shrink-0 text-muted-foreground tabular-nums">
    {shortAgo(iso)}
  </time>
);

/** The pinned Main row (Live view only): the agent's own Chat, its status mark, what main is. Never a menu. */
export function MainRow({
  parentRef,
  parentHandle,
  status,
  archived,
}: {
  parentRef: string;
  parentHandle: string;
  status: AgentStatus | undefined;
  archived: boolean;
}) {
  return (
    <li className={ROW} data-main-row="">
      <Mark status={archived ? undefined : status} />
      <div className="min-w-0">
        <p className="flex min-w-0 items-baseline gap-1.5">
          <span className="min-w-0 truncate font-medium">
            <Link to="/agents/$ref/chat" params={{ ref: parentRef }} className={STRETCH}>
              {SESSIONS_PAGE.main}
            </Link>
          </span>
        </p>
        <p className={LINE2}>
          {archived && (
            <>
              {SESSIONS_PAGE.archivedMain}
              <Sep />
            </>
          )}
          {SESSIONS_PAGE.mainLine(parentHandle)}
        </p>
      </div>
      <span />
    </li>
  );
}

/** One live session: a stretched link to its Chat; line two is the status word, then its first message. */
export function LiveRow({ row, restoring }: { row: SessionRow; restoring?: boolean }) {
  return (
    <li className={ROW}>
      <Mark status={row.status} />
      <div className="min-w-0">
        <Line1 row={row} />
        <p dir="auto" className={LINE2}>
          {restoring ? SESSIONS_SECTION.restoring : statusWord(row.status)}
          <Sep />
          <Quote firstLine={row.firstLine} />
        </p>
      </div>
      <Time iso={row.lastActivityAt} />
    </li>
  );
}

/** The resume kinds an ended row says it couldn't resume. */
const resumeFailed = (row: SessionRow) =>
  row.errorKind === "resume" || row.errorKind === "resume_unrecoverable";

/** An ended row's line two: how it ended, then its first message. An ex-main says it was main instead (M3). */
function EndedLine2({
  row,
  parentHandle,
  again,
}: {
  row: SessionRow;
  parentHandle: string;
  again: boolean;
}) {
  const exMain = row.endedHow === "was_main";
  // A resume that ended it again, or an ordinary session that couldn't be resumed, says so in place of how it ended.
  if (again || (!exMain && row.wasMainUntil === null && resumeFailed(row)))
    return <>{SESSIONS_PAGE.noResume}</>;
  if (exMain && row.wasMainUntil)
    return (
      <>
        {SESSIONS_PAGE.wasMain(formatModified(row.wasMainUntil, new Date()))}
        <Sep />
        {SESSIONS_PAGE.couldntBeResumed}
        <Sep />
        <Quote firstLine={row.firstLine} />
      </>
    );
  const how = row.endedHow === "idle" ? SESSIONS_PAGE.afterIdle : shortHow(row, parentHandle);
  return (
    <>
      {row.endedAt ? SESSIONS_SECTION.ended(shortDay(row.endedAt), how) : SESSIONS_PAGE.endedWord}
      <Sep />
      <Quote firstLine={row.firstLine} />
    </>
  );
}

/** Restore's label, its pending twin sharing one cell, so "Restoring…" never changes the button's width. */
function RestoreLabel({ restoring }: { restoring: boolean }) {
  return (
    <span className="grid">
      <span className="col-start-1 row-start-1 inline-flex items-center justify-center gap-1.5">
        {restoring && <Spinner size="text" />}
        {restoring ? SESSIONS_SECTION.restoring : SESSIONS_SECTION.restore}
      </span>
      <span aria-hidden="true" className="invisible col-start-1 row-start-1">
        {SESSIONS_SECTION.restoring}
      </span>
    </span>
  );
}

/** The ⋯ on an ended row: Delete session… only. */
function RowMenu({ row, parentRef }: { row: SessionRow; parentRef: string }) {
  const trigger = useRef<HTMLButtonElement>(null);
  const handoff = useRef<(() => void) | null>(null);
  const name = sessionLabel(row);
  return (
    <AdaptiveMenu title={name}>
      <AdaptiveMenuTrigger asChild>
        <Button
          ref={trigger}
          variant="ghost"
          size="icon-sm"
          aria-label={`Actions for ${visibleControls(name)}`}
          className="opacity-0 group-hover/row:opacity-100 focus-visible:opacity-100 data-[state=open]:opacity-100 pointer-coarse:opacity-100"
        >
          <MoreHorizontal aria-hidden="true" />
        </Button>
      </AdaptiveMenuTrigger>
      <AdaptiveMenuContent
        align="end"
        onCloseAutoFocus={(e) => {
          const next = handoff.current;
          if (!next) return;
          // The confirm takes focus from the ⋯, and gives it back there if it is cancelled.
          e.preventDefault();
          handoff.current = null;
          trigger.current?.focus();
          next();
        }}
      >
        <AdaptiveMenuItem
          variant="destructive"
          opensOverlay
          onSelect={() => {
            handoff.current = () =>
              showDeleteConfirm({
                ref: row.ref,
                handle: row.handle,
                session: { name: row.name, nameRepeats: row.nameRepeats, parentRef },
              });
          }}
        >
          {DELETE_SESSION.item}
        </AdaptiveMenuItem>
      </AdaptiveMenuContent>
    </AdaptiveMenu>
  );
}

/**
 * One ended session: the name, how it ended and its first message, Restore, and ⋯ with Delete session…. Presentational:
 * the page owns the request and says what state it is in. `blocked`: the parent is archived, so Restore waits for it.
 * `leaving`: the restore went through; the row collapses before the list drops it (nothing else animates, N4).
 */
export function EndedRow({
  row,
  parentRef,
  parentHandle,
  state,
  blocked,
  leaving,
  onRestore,
}: {
  row: SessionRow;
  parentRef: string;
  parentHandle: string;
  state: RestoreState | undefined;
  blocked: boolean;
  leaving: boolean;
  onRestore: () => void;
}) {
  const name = sessionLabel(row);
  const restoring = state?.kind === "restoring";
  return (
    <li
      data-leaving={leaving || undefined}
      inert={leaving || undefined}
      className={cn(
        "grid grid-rows-[1fr] border-b border-border transition-[grid-template-rows,opacity] duration-200 ease-out motion-reduce:transition-none",
        leaving && "grid-rows-[0fr] opacity-0",
      )}
    >
      <div className="min-h-0 overflow-hidden">
        <div className={cn(ROW, "border-b-0")}>
          <Mark />
          {/* At phone width the text column dissolves into the row's grid: line one shares its row with the actions,
              and the lines beneath span under both. */}
          <div className="min-w-0 max-sm:contents">
            <Line1 row={row} className="max-sm:col-start-2 max-sm:row-start-1" />
            <p dir="auto" className={cn(LINE2, PHONE_FULL)}>
              <EndedLine2 row={row} parentHandle={parentHandle} again={state?.kind === "again"} />
            </p>
            {blocked && (
              <p className={cn("text-[0.8125rem] text-muted-foreground", PHONE_FULL)}>
                <Link
                  to="/agents/$ref/chat"
                  params={{ ref: parentRef }}
                  className="relative z-10 hover:text-foreground hover:underline"
                >
                  {ENDED_NOTICE.restoreFirst(parentHandle)}
                </Link>
              </p>
            )}
            {/* Mounted before the text, so a screen reader announces the line when it arrives. */}
            <p role="status" className={cn("text-[0.8125rem] text-muted-foreground", PHONE_FULL)}>
              {state?.kind === "failed" &&
                (state.exMain ? SESSIONS_PAGE.noResumeRetry : SESSIONS_PAGE.restoreFailed)}
            </p>
          </div>
          <div className="relative z-10 flex items-center gap-1 max-sm:col-start-3 max-sm:row-start-1">
            {row.endedAt && <Time iso={row.endedAt} />}
            <Button
              variant="ghost"
              size="sm"
              aria-label={
                restoring
                  ? `Restoring ${visibleControls(name)}…`
                  : `Restore ${visibleControls(name)}`
              }
              aria-disabled={blocked || restoring || undefined}
              aria-busy={restoring || undefined}
              className="pointer-coarse:min-h-10"
              onClick={() => {
                if (!blocked && !restoring) onRestore();
              }}
            >
              <RestoreLabel restoring={restoring} />
            </Button>
            <RowMenu row={row} parentRef={parentRef} />
          </div>
        </div>
      </div>
    </li>
  );
}
