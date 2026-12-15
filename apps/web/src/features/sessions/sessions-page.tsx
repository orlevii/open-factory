import { type AgentSummary, ApiError, type SessionRow } from "@brownie/shared";
import { useInfiniteQuery, useQuery, useQueryClient } from "@tanstack/react-query";
import { Plus, Search } from "lucide-react";
import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { z } from "zod";
import { ErrorLine } from "@/components/error-line";
import { PageBody, PageHeader } from "@/components/page-header";
import { ROW_GRID } from "@/components/row-grid";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { SegmentedControl } from "@/components/ui/segmented-control";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { unarchiveAgent } from "@/features/agents/api";
import { BackToAgent } from "@/features/agents/back-to-agent";
import { isRunning, useAgent, useEndedAgent } from "@/features/agents/use-agent-index";
import { agentDetailQueryOptions, agentsListQueryOptions } from "@/features/session/api";
import { openSheet } from "@/features/sheets/sheet-store";
import { sessionListQueryOptions, sessionsQueryKey } from "./api";
import { SESSION_LABEL, SESSIONS_PAGE, UNAVAILABLE_REASON } from "./copy";
import {
  clearFailedRestores,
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
type SessionsSearch = z.infer<typeof sessionsSearchSchema>;

/** The wait after the last key before the server is asked (design §2.3). */
const SEARCH_DEBOUNCE_MS = 150;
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
    // Typing keeps the rows and the counts on screen until the answer comes; a change of segment or of agent does not:
    // the other segment's rows would be drawn in this one's shape. The key is ["sessions", parent, "list", show, ...].
    placeholderData: (prev, pq) =>
      pq?.queryKey[1] === agentRef && pq?.queryKey[3] === show ? prev : undefined,
  });
  const fetched = useRows(list.data?.pages);
  const counts = useKeptCounts(agentRef, q, list.data?.pages[0]?.counts);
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

  const archived = parent?.archivedAt != null;
  // Restored rows on their way out: each keeps its <li> (and its place) until its collapse is over and the fetched rows
  // no longer hold it, whatever refetch lands meanwhile.
  const [leaving, setLeaving] = useState<ReadonlyMap<string, Leaving>>(() => new Map());
  const leavingRef = useRef(leaving);
  leavingRef.current = leaving;
  const rowsRef = useRef(rows);
  rowsRef.current = rows;
  const listEl = useRef<HTMLUListElement>(null);
  const timers = useRef(new Set<ReturnType<typeof setTimeout>>());
  useEffect(() => {
    // A page entered again starts without the old refusals.
    clearFailedRestores();
    const t = timers.current;
    return () => {
      for (const id of t) clearTimeout(id);
      // A row still collapsing when the page goes has its restore settled: nothing else would clear "Restoring…".
      for (const ref of leavingRef.current.keys()) setRestoreState(ref, undefined);
    };
  }, []);
  const collapse = useCallback(
    (ref: string) => {
      const index = rowsRef.current.findIndex((r) => r.ref === ref);
      const found = rowsRef.current[index];
      if (!found) {
        setRestoreState(ref, undefined);
        void qc.invalidateQueries({ queryKey: sessionsQueryKey(agentRef) });
        return;
      }
      moveFocusOff(listEl.current, ref);
      setLeaving((m) => new Map(m).set(ref, { row: found, index, collapsed: false }));
      void qc.invalidateQueries({ queryKey: sessionsQueryKey(agentRef) });
      const finish = () =>
        setLeaving((m) => {
          const e = m.get(ref);
          return e ? new Map(m).set(ref, { ...e, collapsed: true }) : m;
        });
      if (reducedMotion()) finish();
      else {
        const id = setTimeout(() => {
          timers.current.delete(id);
          finish();
        }, COLLAPSE_MS);
        timers.current.add(id);
      }
    },
    [qc, agentRef],
  );
  useEffect(() => {
    if (list.isFetching || list.isPlaceholderData) return;
    const held = new Set(fetched.map((r) => r.ref));
    const gone = [...leaving.values()].filter(
      (e) => e.collapsed && (show !== "ended" || !held.has(e.row.ref)),
    );
    if (gone.length === 0) return;
    setLeaving((m) => {
      const next = new Map(m);
      for (const e of gone) next.delete(e.row.ref);
      return next;
    });
    for (const e of gone) setRestoreState(e.row.ref, undefined);
    resort();
  }, [leaving, fetched, show, list.isFetching, list.isPlaceholderData, resort]);
  // A row that is live again has no refusal to show.
  useEffect(() => {
    if (show !== "live") return;
    for (const r of fetched)
      if (getRestoreState(r.ref)?.kind === "failed") setRestoreState(r.ref, undefined);
  }, [show, fetched]);
  const shown = useMemo(() => {
    if (show !== "ended" || leaving.size === 0) return rows;
    const have = new Set(rows.map((r) => r.ref));
    const out = [...rows];
    for (const e of [...leaving.values()]
      .filter((e) => !have.has(e.row.ref))
      .sort((a, b) => a.index - b.index))
      out.splice(Math.min(e.index, out.length), 0, e.row);
    return out;
  }, [rows, leaving, show]);

  const endedAgain = useCallback(
    (ref: string) => {
      setRestoreState(ref, { kind: "again" });
      resort();
      void qc.invalidateQueries({ queryKey: sessionsQueryKey(agentRef) });
    },
    [qc, agentRef, resort],
  );
  useWake(endedAgain, collapse);
  const restore = async (row: SessionRow) => {
    const exMain = row.endedHow === "was_main";
    setRestoreState(row.ref, { kind: "restoring", exMain, wake: false });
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
    void qc.invalidateQueries({ queryKey: ["agent", row.ref] });
    const agents = qc.invalidateQueries({ queryKey: ["agents"] });
    if (exMain) {
      // Its resume is still to run: wait for the frame that shows it running, or ended again (PL1).
      setRestoreState(row.ref, { kind: "restoring", exMain: true, wake: true, seenLive: false });
      // A resume that failed re-archives it with the very `endedAt` it had, so nothing on the list changes: the agents
      // list, once it has settled, is what says it is not running. (Still live and starting: a frame will say.)
      await agents;
      const now = getRestoreState(row.ref);
      if (now?.kind === "restoring" && now.wake && agentNow(qc, row.ref) === "archived")
        endedAgain(row.ref);
      return;
    }
    // The row stays until the list no longer has it, never removed on a guess: it collapses, the list is read.
    collapse(row.ref);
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
        actions={canStart && <NewSessionAction unavailable={unavailable} onNew={newSession} />}
      />
      <PageBody>
        <div className="grid gap-3">
          <BackToAgent agentRef={agentRef} handle={parent?.handle} />
          <Toolbar q={q} show={show} counts={counts} onSearch={onSearch} search={search} />
          <div className="grid">
            <ul ref={listEl} tabIndex={-1} className="-mx-2 grid outline-none">
              {show === "live" && (
                <MainRow
                  parentRef={agentRef}
                  parentHandle={handle}
                  status={parent?.status}
                  archived={archived}
                />
              )}
              {shown.map((r) =>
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
                rows={shown}
                show={show}
                q={q}
                counts={counts}
                onShowEnded={() => onSearch({ ...search, show: "ended" }, { replace: false })}
                onNewSession={newSession}
                canStart={canStart && !unavailable}
                onShowLive={() => onSearch({ ...search, show: undefined }, { replace: false })}
              />
            </div>
            {shown.length > 0 && list.hasNextPage && (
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
            )}
          </div>
        </div>
      </PageBody>
    </>
  );
}

/** The header's New session: when the harness can't start sessions it stays, `aria-disabled`, the reason on hover, focus and tap. */
function NewSessionAction({ unavailable, onNew }: { unavailable: boolean; onNew: () => void }) {
  const [open, setOpen] = useState(false);
  const reasonId = useId();
  const button = (
    <Button
      aria-disabled={unavailable || undefined}
      aria-describedby={unavailable ? reasonId : undefined}
      className={unavailable ? "opacity-50" : undefined}
      onClick={(e) => {
        if (!unavailable) return onNew();
        // The trigger's own click closes the tooltip: a tap opens it instead.
        e.preventDefault();
        setOpen(true);
      }}
    >
      <Plus aria-hidden="true" />
      {SESSION_LABEL}
    </Button>
  );
  if (!unavailable) return button;
  return (
    <>
      <Tooltip open={open} onOpenChange={setOpen}>
        <TooltipTrigger asChild>{button}</TooltipTrigger>
        <TooltipContent>{UNAVAILABLE_REASON}</TooltipContent>
      </Tooltip>
      <span id={reasonId} className="sr-only">
        {UNAVAILABLE_REASON}
      </span>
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

/** What the agents list says of a ref now: running or starting (live), archived (or gone), or not loaded. */
function agentNow(
  qc: ReturnType<typeof useQueryClient>,
  ref: string,
): "live" | "archived" | "unknown" {
  const list = qc.getQueryData<AgentSummary[]>(agentsListQueryOptions("exclude").queryKey);
  if (list === undefined) return "unknown";
  const a = list.find((x) => x.ref === ref);
  return a !== undefined && a.archivedAt === null ? "live" : "archived";
}

/** A restored row on its way out (see `collapse`). */
type Leaving = { row: SessionRow; index: number; collapsed: boolean };

const reducedMotion = () =>
  typeof window.matchMedia === "function" &&
  window.matchMedia("(prefers-reduced-motion: reduce)").matches;

/**
 * Keyboard focus leaves the row that is about to go (a restored one) for the next row's link, else the previous one's,
 * else the list; only when it is in that row, so a person who moved on is not pulled back.
 */
function moveFocusOff(list: HTMLElement | null, ref: string): void {
  if (!list) return;
  const links = [...list.querySelectorAll<HTMLElement>("[data-session-link]")];
  const at = links.findIndex((l) => l.dataset.sessionLink === ref);
  const li = links[at]?.closest("li");
  if (!li?.contains(document.activeElement)) return;
  const stays = (l: HTMLElement) => !l.closest("[data-leaving]");
  const next = links.slice(at + 1).find(stays) ?? links.slice(0, at).reverse().find(stays);
  (next ?? list).focus();
}

/** The counts last answered for this agent and search: a change of segment keeps them on screen, and a new search not. */
function useKeptCounts(agentRef: string, q: string, counts: Counts): Counts {
  const kept = useRef<{ key: string; counts: Counts }>({ key: "", counts: undefined });
  const key = `${agentRef}\u0000${q}`;
  if (counts) kept.current = { key, counts };
  return counts ?? (kept.current.key === key ? kept.current.counts : undefined);
}

/**
 * Ends the wait of an ex-main's Restore (PL1): its resume runs after the request answers, and the answer is a summary
 * frame showing it running (the row collapses), or archived again (`onAgain`). The page also reads the agents list once
 * the request has settled, for a failure no frame reports; this is the backstop for when nothing does.
 */
function useWake(onAgain: (ref: string) => void, onRestored: (ref: string) => void) {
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
      if (live && isRunning(a)) {
        // Done waiting: the row leaves like any restored one.
        setRestoreState(ref, { kind: "restoring", exMain: true, wake: false });
        onRestored(ref);
      } else if (!live && st.seenLive) onAgain(ref);
      else if (live && !st.seenLive) setRestoreState(ref, { ...st, seenLive: true });
      const now = getRestoreState(ref);
      if (now?.kind !== "restoring" || !now.wake || waits.current.has(ref)) continue;
      waits.current.set(
        ref,
        setTimeout(() => {
          waits.current.delete(ref);
          const cur = getRestoreState(ref);
          if (cur?.kind !== "restoring" || !cur.wake) return;
          // Nothing said how the resume went: read what is true now. Archived (or gone from the list) is ended again.
          void qc.refetchQueries({ queryKey: ["agents"] }).then(() => {
            const again = getRestoreState(ref);
            if (again?.kind !== "restoring" || !again.wake) return;
            if (agentNow(qc, ref) === "live") {
              setRestoreState(ref, { kind: "restoring", exMain: true, wake: false });
              onRestored(ref);
            } else onAgain(ref);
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
  }, [agents, version, qc, onAgain, onRestored]);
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
    <div className={`-mx-2 grid ${ROW_GRID} items-center py-3 text-sm text-muted-foreground`}>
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
  // Rows are there: paging (Show 50 more) is the page's, outside this live region.
  return null;
}
