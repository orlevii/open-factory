import { type AgentSummary, ApiError, type SessionRow } from "@brownie/shared";
import {
  keepPreviousData,
  useInfiniteQuery,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { Plus, Search } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { z } from "zod";
import { ErrorLine } from "@/components/error-line";
import { PageBody, PageHeader } from "@/components/page-header";
import { ROW_GRID } from "@/components/row-grid";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { SegmentedControl } from "@/components/ui/segmented-control";
import { unarchiveAgent } from "@/features/agents/api";
import { BackToAgent } from "@/features/agents/back-to-agent";
import { isRunning, useAgent, useEndedAgent } from "@/features/agents/use-agent-index";
import { agentDetailQueryOptions, agentsListQueryOptions } from "@/features/session/api";
import { openSheet } from "@/features/sheets/sheet-store";
import { sessionListQueryOptions, sessionsQueryKey } from "./api";
import { SESSION_LABEL, SESSIONS_PAGE, UNAVAILABLE_REASON } from "./copy";
import {
  getRestoreState,
  setRestoreState,
  useRestoreState,
  useRestoreVersion,
  wakeRefs,
} from "./restore-state";
import { EndedRow, LiveRow, MainRow } from "./session-row";

/** The page's search params: `q` is the search, `show=ended` the Ended segment (Live is no param). */
export const sessionsSearchSchema = z.object({
  q: z.string().optional().catch(undefined),
  show: z.literal("ended").optional().catch(undefined),
});
export type SessionsSearch = z.infer<typeof sessionsSearchSchema>;

/** The wait after the last key before the server is asked (design §2.3). */
export const SEARCH_DEBOUNCE_MS = 150;
/** How long a restored row takes to collapse (N4); the list drops it once it has. */
const COLLAPSE_MS = 200;
/** How long an ex-main's resume is waited for before the page reads what is true (a frame may never say). */
export const WAKE_TIMEOUT_MS = 20_000;

/** The parent: its live summary, else its ended one, else its detail (a page opened cold on an archived agent). */
function useParent(ref: string): AgentSummary | undefined {
  const live = useAgent(ref);
  const ended = useEndedAgent(ref);
  const detail = useQuery({ ...agentDetailQueryOptions(ref), enabled: !live && !ended });
  return live ?? ended ?? detail.data?.agent;
}

/** Rows of every loaded page, once each by ref (a row that moved between pages is not drawn twice, S8). */
function useRows(pages: readonly { rows: SessionRow[] }[] | undefined): SessionRow[] {
  return useMemo(() => {
    const seen = new Set<string>();
    const out: SessionRow[] = [];
    for (const p of pages ?? [])
      for (const r of p.rows)
        if (!seen.has(r.ref)) {
          seen.add(r.ref);
          out.push(r);
        }
    return out;
  }, [pages]);
}

/**
 * Keeps the shown order steady (S8): fresh data lands in place on the rows already shown, new ones come last and gone
 * ones drop; the list re-sorts only on a trigger: mount, window focus, a change of segment or search, or an explicit
 * refetch (`resort`). A status frame's refetch never moves a row under the pointer.
 */
function useStableRows(
  rows: SessionRow[],
  key: string,
  settled: boolean,
): { rows: SessionRow[]; resort: () => void } {
  const order = useRef<{ key: string; refs: string[] }>({ key, refs: [] });
  const pending = useRef(true);
  const [epoch, bump] = useState(0);
  // biome-ignore lint/correctness/useExhaustiveDependencies: `epoch` is a resort asked for
  const shown = useMemo(() => {
    if (order.current.key !== key) {
      order.current = { key, refs: [] };
      pending.current = true;
    }
    if (pending.current) {
      // Until the answer is in, the server's order is the order.
      order.current.refs = rows.map((r) => r.ref);
      if (settled) pending.current = false;
      return rows;
    }
    const at = new Map(order.current.refs.map((ref, i) => [ref, i]));
    const pos = (r: SessionRow) => at.get(r.ref) ?? 0;
    const known = rows.filter((r) => at.has(r.ref)).sort((a, b) => pos(a) - pos(b));
    const out = [...known, ...rows.filter((r) => !at.has(r.ref))];
    order.current.refs = out.map((r) => r.ref);
    return out;
  }, [rows, key, settled, epoch]);
  const resort = useCallback(() => {
    pending.current = true;
    bump((n) => n + 1);
  }, []);
  return { rows: shown, resort };
}

/**
 * The Sessions page (design §2): lead row, title and New session, the search and the Live / Ended control, the pinned
 * Main row, and two-line rows, fifty at a time from the server (which searches, counts and pages).
 */
export function SessionsPage({
  agentRef,
  search,
  onSearch,
}: {
  agentRef: string;
  search: SessionsSearch;
  /** Writes the search params; `replace` for a keystroke, which must not fill the history. */
  onSearch: (next: SessionsSearch, opts: { replace: boolean }) => void;
}) {
  const parent = useParent(agentRef);
  const handle = parent?.handle ?? "…";
  const show = search.show === "ended" ? "ended" : "live";
  const q = (search.q ?? "").trim();
  const qc = useQueryClient();

  const list = useInfiniteQuery({
    ...sessionListQueryOptions(agentRef, { show, q }),
    // Typing or switching segments keeps the rows and the counts on screen until the answer comes.
    placeholderData: keepPreviousData,
  });
  const fetched = useRows(list.data?.pages);
  const counts = list.data?.pages[0]?.counts;
  const { rows, resort } = useStableRows(
    fetched,
    `${show}\u0000${q}`,
    !list.isFetching && !list.isPlaceholderData,
  );
  const { refetch } = list;
  useEffect(() => {
    const onFocus = () => {
      resort();
      void refetch();
    };
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, [resort, refetch]);

  useWake(agentRef, fetched, resort);

  const archived = parent?.archivedAt != null;
  const [leaving, setLeaving] = useState<ReadonlySet<string>>(() => new Set());
  const timers = useRef(new Set<ReturnType<typeof setTimeout>>());
  useEffect(() => {
    const t = timers.current;
    return () => {
      for (const id of t) clearTimeout(id);
    };
  }, []);
  const restore = async (row: SessionRow) => {
    const exMain = row.endedHow === "was_main";
    setRestoreState(row.ref, { kind: "restoring", exMain, wake: false, endedAt: row.endedAt });
    try {
      await unarchiveAgent(row.ref);
    } catch (err) {
      // A parent archived meanwhile is the "Restore @agent first." line, which the page shows from the parent itself.
      if (err instanceof ApiError && err.code === "parent_archived") {
        void qc.invalidateQueries({ queryKey: ["agents"] });
        setRestoreState(row.ref, undefined);
      } else setRestoreState(row.ref, { kind: "failed", exMain });
      return;
    }
    void qc.invalidateQueries({ queryKey: ["agents"] });
    void qc.invalidateQueries({ queryKey: ["agent", row.ref] });
    if (exMain) {
      // Its resume is still to run: wait for the frame that shows it running, or ended again (PL1).
      setRestoreState(row.ref, {
        kind: "restoring",
        exMain: true,
        wake: true,
        seenLive: false,
        endedAt: row.endedAt,
      });
      return;
    }
    // The row stays until the list has it, never removed on a guess: it collapses first, then the list is read.
    setLeaving((s) => new Set(s).add(row.ref));
    const id = setTimeout(() => {
      timers.current.delete(id);
      setRestoreState(row.ref, undefined);
      setLeaving((s) => {
        const next = new Set(s);
        next.delete(row.ref);
        return next;
      });
      resort();
      void qc.invalidateQueries({ queryKey: sessionsQueryKey(agentRef) });
    }, COLLAPSE_MS);
    timers.current.add(id);
  };

  const newSession = () =>
    openSheet({
      kind: "new-session",
      sourceRef: agentRef,
      sourceHandle: handle,
      parentRef: agentRef,
      parentHandle: handle,
    });
  const unavailable = parent?.sessions === "unavailable";
  const canStart = parent !== undefined && !archived && parent.sessions !== undefined;

  return (
    <>
      <PageHeader
        title={SESSIONS_PAGE.title}
        documentTitle={`${SESSIONS_PAGE.title} · @${handle}`}
        actions={
          canStart && (
            <Button
              aria-disabled={unavailable || undefined}
              title={unavailable ? UNAVAILABLE_REASON : undefined}
              onClick={() => {
                if (!unavailable) newSession();
              }}
            >
              <Plus aria-hidden="true" />
              {SESSION_LABEL}
            </Button>
          )
        }
      />
      <PageBody>
        <div className="grid gap-3">
          <BackToAgent agentRef={agentRef} handle={parent?.handle} />
          <Toolbar q={q} show={show} counts={counts} onSearch={onSearch} search={search} />
          <div className="grid">
            <ul className="-mx-2 grid border-t border-border">
              {show === "live" && (
                <MainRow
                  parentRef={agentRef}
                  parentHandle={handle}
                  status={parent?.status}
                  archived={archived}
                />
              )}
              {rows.map((r) =>
                show === "live" ? (
                  <LiveRowWithState key={r.ref} row={r} />
                ) : (
                  <EndedRowWithState
                    key={r.ref}
                    row={r}
                    parentRef={agentRef}
                    parentHandle={handle}
                    blocked={archived}
                    leaving={leaving.has(r.ref)}
                    onRestore={() => void restore(r)}
                  />
                ),
              )}
            </ul>
            <div aria-live="polite">
              <Below
                list={list}
                rows={rows}
                show={show}
                q={q}
                counts={counts}
                onShowEnded={() => onSearch({ ...search, show: "ended" }, { replace: false })}
                onNewSession={newSession}
                canStart={canStart && !unavailable}
                onShowLive={() => onSearch({ ...search, show: undefined }, { replace: false })}
              />
            </div>
          </div>
        </div>
      </PageBody>
    </>
  );
}

function LiveRowWithState({ row }: { row: SessionRow }) {
  const state = useRestoreState(row.ref);
  return <LiveRow row={row} restoring={state?.kind === "restoring"} />;
}

function EndedRowWithState(
  p: Omit<React.ComponentProps<typeof EndedRow>, "state"> & { row: SessionRow },
) {
  const state = useRestoreState(p.row.ref);
  return <EndedRow {...p} state={state} />;
}

/**
 * Ends the wait of an ex-main's Restore (PL1): its resume runs after the request answers, and the answer is a summary
 * frame showing it running, or archived again (its later `endedAt` on the list says the same when no frame showed it
 * live in between).
 */
function useWake(parentRef: string, rows: readonly SessionRow[], resort: () => void) {
  const qc = useQueryClient();
  const agents = useQuery(agentsListQueryOptions("exclude")).data;
  const version = useRestoreVersion();
  // The bounded wait per ref: a frame that never shows it live must not leave "Restoring…" for good.
  const waits = useRef(new Map<string, ReturnType<typeof setTimeout>>());
  useEffect(() => {
    const t = waits.current;
    return () => {
      for (const id of t.values()) clearTimeout(id);
      t.clear();
    };
  }, []);
  // biome-ignore lint/correctness/useExhaustiveDependencies: `version` is the store's change, read through `wakeRefs`
  useEffect(() => {
    for (const [ref, st] of wakeRefs()) {
      const a = agents?.find((x) => x.ref === ref);
      const live = a !== undefined && a.archivedAt === null;
      const row = rows.find((r) => r.ref === ref);
      const endedAgain = row?.endedAt !== undefined && row.endedAt !== st.endedAt;
      const done = (next: "ok" | "again") => {
        setRestoreState(ref, next === "ok" ? undefined : { kind: "again" });
        resort();
        void qc.invalidateQueries({ queryKey: sessionsQueryKey(parentRef) });
      };
      if (live && isRunning(a)) done("ok");
      else if (endedAgain || (!live && st.seenLive)) done("again");
      else if (live && !st.seenLive) setRestoreState(ref, { ...st, seenLive: true });
      const now = getRestoreState(ref);
      if (now?.kind !== "restoring" || !now.wake || waits.current.has(ref)) continue;
      waits.current.set(
        ref,
        setTimeout(() => {
          waits.current.delete(ref);
          if (getRestoreState(ref)?.kind !== "restoring") return;
          // Nothing said how the resume went: read what is true now. Archived (or gone from the list) is ended again.
          void qc.refetchQueries({ queryKey: ["agents"] }).then(() => {
            const list = qc.getQueryData<AgentSummary[]>(
              agentsListQueryOptions("exclude").queryKey,
            );
            const a = list?.find((x) => x.ref === ref);
            setRestoreState(
              ref,
              a !== undefined && a.archivedAt === null ? undefined : { kind: "again" },
            );
            resort();
            void qc.invalidateQueries({ queryKey: sessionsQueryKey(parentRef) });
          });
        }, WAKE_TIMEOUT_MS),
      );
    }
    // A state that has ended needs no wait.
    const open = new Set(wakeRefs().map(([r]) => r));
    for (const [ref, id] of waits.current)
      if (!open.has(ref)) {
        clearTimeout(id);
        waits.current.delete(ref);
      }
  }, [agents, rows, version, parentRef, qc, resort]);
}

type Counts = { live: number; ended: number } | undefined;

function Toolbar({
  q,
  show,
  counts,
  search,
  onSearch,
}: {
  q: string;
  show: "live" | "ended";
  counts: Counts;
  search: SessionsSearch;
  onSearch: (next: SessionsSearch, opts: { replace: boolean }) => void;
}) {
  const [text, setText] = useState(q);
  // The value last written to the URL: a `q` that comes back different is a navigation (back, a link), taken as typed.
  const written = useRef(q);
  const [prevQ, setPrevQ] = useState(q);
  if (q !== prevQ) {
    setPrevQ(q);
    if (q !== written.current) {
      written.current = q;
      setText(q);
    }
  }
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const latest = useRef({ search, onSearch });
  latest.current = { search, onSearch };
  const push = useCallback((value: string) => {
    clearTimeout(timer.current);
    const next = value.trim();
    if (next === written.current) return;
    written.current = next;
    const { search: s, onSearch: go } = latest.current;
    go({ ...s, q: next === "" ? undefined : next }, { replace: true });
  }, []);
  useEffect(() => () => clearTimeout(timer.current), []);
  const type = (value: string) => {
    setText(value);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => push(value), SEARCH_DEBOUNCE_MS);
  };
  const slot = (n: number | undefined) => (
    // Fixed width before the counts load, so the control doesn't change size when they arrive.
    <span className="inline-block min-w-[1.5ch] text-center tabular-nums">{n ?? ""}</span>
  );
  return (
    <div className="grid gap-2 border-b border-border pb-3 md:flex md:items-center md:justify-between">
      <div className="relative w-full md:max-w-96">
        <Search
          aria-hidden="true"
          className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground"
        />
        <Input
          type="search"
          aria-label={SESSIONS_PAGE.search}
          placeholder={SESSIONS_PAGE.search}
          value={text}
          className="pl-8"
          onChange={(e) => type(e.target.value)}
          onKeyDown={(e) => {
            // Esc clears the search, and only the search: a sheet or menu open on top takes its own Esc.
            if (e.key !== "Escape" || e.defaultPrevented || text === "") return;
            if (document.querySelector('[role="dialog"],[role="menu"],[role="alertdialog"]'))
              return;
            e.preventDefault();
            setText("");
            push("");
          }}
        />
      </div>
      <SegmentedControl
        legend={SESSIONS_PAGE.segments}
        name="sessions-show"
        value={show}
        block
        className="md:w-auto"
        options={[
          {
            value: "live",
            label: (
              <>
                {SESSIONS_PAGE.live} · {slot(counts?.live)}
              </>
            ),
          },
          {
            value: "ended",
            label: (
              <>
                {SESSIONS_PAGE.ended} · {slot(counts?.ended)}
              </>
            ),
          },
        ]}
        onChange={(v) =>
          onSearch({ ...search, show: v === "ended" ? "ended" : undefined }, { replace: false })
        }
      />
    </div>
  );
}

/** One muted line on the rows' grid (an empty state): its text starts where the rows' text does. */
function Line({ children }: { children: React.ReactNode }) {
  return (
    <div className={`grid ${ROW_GRID} items-center py-3 text-sm text-muted-foreground`}>
      <span aria-hidden="true" />
      <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">{children}</div>
    </div>
  );
}

/** What sits under the rows: loading, the error, an empty state, or Show 50 more (design §2.4). */
function Below({
  list,
  rows,
  show,
  q,
  counts,
  onShowEnded,
  onShowLive,
  onNewSession,
  canStart,
}: {
  list: {
    isPending: boolean;
    isError: boolean;
    hasNextPage: boolean;
    isFetchingNextPage: boolean;
    fetchNextPage: () => unknown;
    refetch: () => unknown;
  };
  rows: SessionRow[];
  show: "live" | "ended";
  q: string;
  counts: Counts;
  onShowEnded: () => void;
  onShowLive: () => void;
  onNewSession: () => void;
  canStart: boolean;
}) {
  if (list.isPending)
    return (
      <div data-testid="sessions-loading" aria-hidden="true" className="grid">
        {[0, 1, 2].map((i) => (
          <div
            key={i}
            className="flex h-14 items-center gap-2 border-b border-border px-2 pointer-coarse:h-16"
          >
            <span className="size-3 shrink-0" />
            <div className="grid flex-1 gap-1.5">
              <span className="h-3.5 w-1/4 rounded-sm bg-muted" />
              <span className="h-3 w-2/3 rounded-sm bg-muted" />
            </div>
          </div>
        ))}
      </div>
    );
  if (list.isError && rows.length === 0)
    return (
      <div className="py-3">
        <ErrorLine inRows text={SESSIONS_PAGE.loadFailed} onRetry={() => void list.refetch()} />
      </div>
    );
  if (rows.length === 0) {
    if (q !== "") {
      const other = (show === "live" ? counts?.ended : counts?.live) ?? 0;
      if (other === 0) return <Line>{SESSIONS_PAGE.noMatch(q)}</Line>;
      return show === "live" ? (
        <Line>
          <span>
            {SESSIONS_PAGE.noLiveMatch(q)} {SESSIONS_PAGE.otherDo(other)}
          </span>
          <Button variant="ghost" size="sm" onClick={onShowEnded}>
            {SESSIONS_PAGE.showEnded}
          </Button>
        </Line>
      ) : (
        <Line>
          <span>
            {SESSIONS_PAGE.noEndedMatch(q)} {SESSIONS_PAGE.otherLiveDo(other)}
          </span>
          <Button variant="ghost" size="sm" onClick={onShowLive}>
            {SESSIONS_PAGE.showLive}
          </Button>
        </Line>
      );
    }
    return show === "live" ? (
      <Line>
        <span>{SESSIONS_PAGE.noOthers}</span>
        {canStart && (
          <Button variant="ghost" size="sm" onClick={onNewSession}>
            {SESSION_LABEL}
          </Button>
        )}
      </Line>
    ) : (
      <Line>{SESSIONS_PAGE.noEnded}</Line>
    );
  }
  // A search that matches no session in Live still leaves Main pinned, with "No sessions match" under it (S9); the
  // rows above are then none, so this is the branch above. Here there are rows: only paging is left.
  return list.hasNextPage ? (
    <div className="py-2">
      <Button
        variant="ghost"
        size="sm"
        aria-disabled={list.isFetchingNextPage || undefined}
        onClick={() => {
          if (!list.isFetchingNextPage) void list.fetchNextPage();
        }}
      >
        {SESSIONS_PAGE.showMore}
      </Button>
    </div>
  ) : null;
}
