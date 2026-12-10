import type { AgentSummary } from "@open-factory/shared";
import { QueryClientContext, useQuery } from "@tanstack/react-query";
import { useCallback, useContext, useSyncExternalStore } from "react";
import { usePrincipal } from "@/features/principals/use-principal";
import { agentDetailQueryOptions, agentsListQueryOptions } from "@/features/session/api";

/** A ref index per list-data identity: a status frame costs one O(n) build, however many chips
 *  select from it. Read it inside a `select`, never return it from one: a `Map` returned from a
 *  `select` would lose structural sharing. */
const INDEXES = new WeakMap<AgentSummary[], Map<string, AgentSummary>>();
export function agentIndex(list: AgentSummary[]): Map<string, AgentSummary> {
  let m = INDEXES.get(list);
  if (!m) {
    m = new Map(list.map((a) => [a.ref, a]));
    INDEXES.set(list, m);
  }
  return m;
}

/** The live agent with this ref. Identity-stable across frames that don't change that agent. */
export function useAgent(ref: string): AgentSummary | undefined {
  const select = useCallback((l: AgentSummary[]) => agentIndex(l).get(ref), [ref]);
  return useQuery({ ...agentsListQueryOptions("exclude"), refetchOnMount: false, select }).data;
}

/** Whether the ref is a live agent; undefined until the list has loaded. Unlike the chips' reads
 *  it may fetch the list itself: the sidebar asks even while its tree is not mounted. */
export function useIsLiveAgent(ref: string): boolean | undefined {
  const select = useCallback((l: AgentSummary[]) => agentIndex(l).has(ref), [ref]);
  return useQuery({ ...agentsListQueryOptions("exclude"), select }).data;
}

/** An ended agent from the cached ended list. A cache read only: a chip never fetches that list. */
export function useEndedAgent(ref: string): AgentSummary | undefined {
  const select = useCallback((l: AgentSummary[]) => agentIndex(l).get(ref), [ref]);
  return useQuery({ ...agentsListQueryOptions("only"), enabled: false, select }).data;
}

/** The agent's current handle: the principals cache (a rename patches it at once), else the lists; undefined while
 *  neither knows it (a cold cache). For an action that carries the handle, which must wait for it. */
export function useKnownHandle(ref: string): string | undefined {
  const p = usePrincipal(ref).principal;
  const live = useAgent(ref);
  const ended = useEndedAgent(ref);
  return p?.handle ?? (live ?? ended)?.handle;
}

/** The agent's current handle for text; "…" while nothing knows it. */
export function useHandle(ref: string): string {
  return useKnownHandle(ref) ?? "…";
}

const LIVE_KEY = agentsListQueryOptions("exclude").queryKey;
const ENDED_KEY = agentsListQueryOptions("only").queryKey;
const NO_SUBSCRIBE = () => () => {};

/**
 * The ref an avatar's generated face is seeded from. A branch wears its parent's face (design §2.1): the server mirrors
 * the parent's avatar image and colour on the branch, but the face itself is drawn here from a ref, so a branch known
 * to the live list, the ended list or its own detail (an ended branch's page) resolves to its parent's ref; anything
 * else is itself. A plain cache read (it never fetches) that re-renders only when the resolved ref changes; outside a
 * QueryClient (a bare avatar) every ref is itself.
 */
export function useAvatarSeed(ref: string): string {
  const qc = useContext(QueryClientContext);
  const subscribe = useCallback(
    (changed: () => void) =>
      qc
        ? qc.getQueryCache().subscribe(({ query: { queryKey: k } }) => {
            if (k[0] === LIVE_KEY[0] || (k[0] === "agent" && k[1] === ref)) changed();
          })
        : NO_SUBSCRIBE(),
    [qc, ref],
  );
  const seed = () => {
    if (!qc) return ref;
    const of = (list: AgentSummary[] | undefined) =>
      list ? agentIndex(list).get(ref)?.branch?.parentRef : undefined;
    return (
      of(qc.getQueryData(LIVE_KEY)) ??
      of(qc.getQueryData(ENDED_KEY)) ??
      qc.getQueryData(agentDetailQueryOptions(ref).queryKey)?.agent.branch?.parentRef ??
      ref
    );
  };
  return useSyncExternalStore(subscribe, seed, seed);
}

/**
 * The statuses with a live process the server restarts (its restartable set): working, waiting, idle, rate-limited and
 * paused (a takeover keeps the process; a config change's restart waits for the hand-back). An errored agent has the
 * header's Restart instead.
 */
const RESTARTABLE: ReadonlySet<AgentSummary["status"]> = new Set([
  "working",
  "waiting",
  "idle",
  "rate_limited",
  "paused",
]);

/** Whether the agent has a live process: a config change restarts it, else applies at next start. */
export const isRunning = (a: Pick<AgentSummary, "status">) => RESTARTABLE.has(a.status);

/**
 * How many of the agent's own direct reports are running, from the live agents list (its manager doesn't matter, so
 * this holds while a draft changes it). 0 until the list has loaded.
 */
export function useRunningReports(ref: string): number {
  const select = useCallback(
    (l: AgentSummary[]) =>
      l.filter((a) => a.reportsTo.kind === "agent" && a.reportsTo.ref === ref && isRunning(a))
        .length,
    [ref],
  );
  return useQuery({ ...agentsListQueryOptions("exclude"), select }).data ?? 0;
}
