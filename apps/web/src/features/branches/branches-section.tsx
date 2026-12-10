import type { AgentSummary, BranchRow } from "@open-factory/shared";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Isolated, visibleControls } from "@/components/untrusted-text";
import { useHeldList } from "@/features/inbox/use-held-list";
import { StatusGlyph, statusLabel } from "@/features/session/status-badge";
import { ago } from "@/features/settings/shared";
import { branchesQueryOptions } from "./api";
import { BRANCHES_SECTION, shortAgo } from "./copy";

/** Live rows shown before "Show N more" (design §6.2). */
export const LIVE_VISIBLE = 5;

const keyOf = (r: BranchRow) => r.ref;
// A row the list dropped while it was held stays as it was last read; the next release removes it.
const stay = (r: BranchRow) => r;
const byActivity = (a: BranchRow, b: BranchRow) => b.lastActivityAt.localeCompare(a.lastActivityAt);

/** One live branch: a link to its Chat. Presentational: the row's data comes by props. */
export function LiveBranchRow({ row, parentHandle }: { row: BranchRow; parentHandle: string }) {
  const name = row.name ?? row.handle.slice(row.handle.lastIndexOf("-") + 1);
  const status = statusLabel(row.status, "short").toLowerCase();
  const message = row.lastMessage?.body;
  return (
    <li>
      <Link
        to="/agents/$ref/chat"
        params={{ ref: row.ref }}
        aria-label={`${name}, ${status}, ${ago(row.lastActivityAt)}: ${
          message ? visibleControls(message) : BRANCHES_SECTION.noMessage(parentHandle)
        }`}
        className="grid min-h-8 gap-0.5 rounded-md py-1 outline-none hover:bg-muted/50 focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:min-h-12"
      >
        <span className="flex min-w-0 items-center gap-1.5">
          <StatusGlyph status={row.status} />
          <span className="min-w-0 flex-1 truncate font-medium">
            <Isolated>{name}</Isolated>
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
            BRANCHES_SECTION.noMessage(parentHandle)
          )}
        </span>
      </Link>
    </li>
  );
}

/**
 * A parent's branches in Agent details (design §6): live by latest activity, then the archived count. It exists only
 * when the parent has a branch (no empty state), so a parent with none fetches nothing.
 */
export function BranchesSection({ agent }: { agent: AgentSummary }) {
  if (agent.branchCount <= 0) return null;
  return <BranchesBody agent={agent} />;
}

function Title({ children }: { children: string }) {
  return <h3 className="text-xs font-medium text-muted-foreground">{children}</h3>;
}

function BranchesBody({ agent }: { agent: AgentSummary }) {
  const q = useQuery(branchesQueryOptions(agent.ref));
  return (
    <section className="grid gap-2 border-b border-border px-4 py-3 text-[0.8125rem] leading-[1.125rem]">
      {q.data ? (
        <Loaded live={q.data.live} archived={q.data.archived} parentHandle={agent.handle} />
      ) : (
        <>
          <Title>{BRANCHES_SECTION.title(0)}</Title>
          {q.isError ? (
            <p className="flex flex-wrap items-center gap-x-1 text-muted-foreground">
              {BRANCHES_SECTION.loadFailed}
              <Button variant="ghost" size="sm" onClick={() => void q.refetch()}>
                {BRANCHES_SECTION.retry}
              </Button>
            </p>
          ) : (
            <p data-testid="branches-loading" className="min-h-4.5 text-muted-foreground" />
          )}
        </>
      )}
    </section>
  );
}

function Loaded({
  live,
  archived,
  parentHandle,
}: {
  live: readonly BranchRow[];
  archived: readonly BranchRow[];
  parentHandle: string;
}) {
  // Derived while rendering; the hold keeps the order still while the pointer or focus is inside the list.
  const sorted = live.toSorted(byActivity);
  const { rows, handlers } = useHeldList(sorted, keyOf, stay);
  const [expanded, setExpanded] = useState(false);
  const shown = expanded ? rows : rows.slice(0, LIVE_VISIBLE);
  const hidden = rows.length - shown.length;
  return (
    <>
      <Title>{BRANCHES_SECTION.title(live.length)}</Title>
      {rows.length > 0 && (
        <ul className="grid gap-1" {...handlers}>
          {shown.map((r) => (
            <LiveBranchRow key={r.ref} row={r} parentHandle={parentHandle} />
          ))}
        </ul>
      )}
      {hidden > 0 && (
        <Button
          variant="ghost"
          size="sm"
          className="justify-self-start"
          onClick={() => setExpanded(true)}
        >
          {BRANCHES_SECTION.showMore(hidden)}
        </Button>
      )}
      {archived.length > 0 && (
        <p className="text-muted-foreground">{BRANCHES_SECTION.archived(archived.length)}</p>
      )}
    </>
  );
}
