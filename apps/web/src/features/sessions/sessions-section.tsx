import type { AgentSummary, SessionRow } from "@brownie/shared";
import { useInfiniteQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { Button } from "@/components/ui/button";
import { Isolated, visibleControls } from "@/components/untrusted-text";
import { useHeldList, useHold } from "@/features/inbox/use-held-list";
import { LINK_CLASS } from "@/features/session/message-block";
import { StatusGlyph, statusLabel } from "@/features/session/status-badge";
import { ago } from "@/features/settings/shared";
import { PANEL_SESSIONS, sessionListQueryOptions } from "./api";
import { SESSIONS_SECTION, shortAgo } from "./copy";
import { idOf, sessionLabel } from "./label";

const keyOf = (r: SessionRow) => r.ref;
// A row the list dropped while it was held stays as it was last read; the next release removes it.
const stay = (r: SessionRow) => r;
const byActivity = (a: SessionRow, b: SessionRow) =>
  b.lastActivityAt.localeCompare(a.lastActivityAt);

/**
 * A panel row's mark: a working session keeps its own (the eyes); an idle or hibernated one draws nothing at rest
 * (DESIGN.md), the 12px slot kept so the names line up.
 */
function PanelMark({ status }: { status: SessionRow["status"] }) {
  if (status === "idle" || status === "hibernated")
    return <span aria-hidden="true" className="size-3 shrink-0" />;
  return <StatusGlyph status={status} />;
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
          <PanelMark status={row.status} />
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

/** "All sessions · N →": the Sessions page of a main, with N its live and ended sessions. */
export function AllSessionsLink({ parentRef, count }: { parentRef: string; count: number }) {
  return (
    <Link
      to="/agents/$ref/sessions"
      params={{ ref: parentRef }}
      className={`justify-self-start ${LINK_CLASS}`}
    >
      {SESSIONS_SECTION.all(count)}
      <span aria-hidden="true"> →</span>
    </Link>
  );
}

/**
 * A parent's sessions in Agent details (design §3): the five most recently active live ones, then "All sessions · N
 * →". It exists only when the parent has a session (no empty state) and is not a Chief of Staff, so a parent with
 * none fetches nothing.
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
  const q = useInfiniteQuery(
    sessionListQueryOptions(agent.ref, { show: "live", limit: PANEL_SESSIONS }),
  );
  // While the pointer or focus is anywhere in the section, the list does not move.
  const hold = useHold();
  const live = q.data?.pages[0]?.rows;
  const { rows } = useHeldList(
    live?.toSorted(byActivity) ?? [],
    keyOf,
    stay,
    undefined,
    undefined,
    hold,
  );
  return (
    <section
      className="grid gap-2 border-b border-border px-4 py-3 text-[0.8125rem] leading-[1.125rem]"
      {...hold.handlers}
    >
      {live ? (
        <>
          <Title>{SESSIONS_SECTION.title(q.data?.pages[0]?.counts.live ?? rows.length)}</Title>
          {rows.length > 0 ? (
            <ul className="grid gap-1">
              {rows.slice(0, PANEL_SESSIONS).map((r) => (
                <LiveSessionRow key={r.ref} row={r} parentHandle={agent.handle} />
              ))}
            </ul>
          ) : (
            <p className="text-muted-foreground">{SESSIONS_SECTION.noLive}</p>
          )}
          <AllSessionsLink parentRef={agent.ref} count={agent.sessionCount} />
        </>
      ) : (
        <>
          <Title>{SESSIONS_SECTION.title(0)}</Title>
          {q.isError ? (
            <p className="flex flex-wrap items-center gap-x-1 text-muted-foreground">
              {SESSIONS_SECTION.loadFailed}{" "}
              <Button
                variant="ghost"
                size="sm"
                aria-disabled={q.isFetching || undefined}
                aria-busy={q.isFetching || undefined}
                onClick={() => {
                  if (!q.isFetching) void q.refetch();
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
