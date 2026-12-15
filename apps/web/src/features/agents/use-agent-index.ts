import type { AgentSummary } from "@brownie/shared";
import { type QueryClient, QueryClientContext, useQuery } from "@tanstack/react-query";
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

/** session ref -> parent ref, derived once per list-data identity (sessions only). */
const PARENTS = new WeakMap<AgentSummary[], Map<string, string>>();
function parentMap(list: AgentSummary[]): Map<string, string> {
  let m = PARENTS.get(list);
  if (!m) {
    m = new Map();
    for (const a of list) if (a.session?.parentRef) m.set(a.ref, a.session.parentRef);
    PARENTS.set(list, m);
  }
  return m;
}

/** One store per QueryClient: a single QueryCache subscription shared by every avatar. */
interface SeedStore {
  subscribe: (cb: () => void) => () => void;
  seed: (ref: string) => string;
}
const STORES = new WeakMap<QueryClient, SeedStore>();
const NO_SUBSCRIBE = () => () => {};

function seedStore(qc: QueryClient): SeedStore {
  let store = STORES.get(qc);
  if (store) return store;
  const listeners = new Set<() => void>();
  let unsub: (() => void) | undefined;
  store = {
    subscribe(cb) {
      listeners.add(cb);
      // Only data changes matter ("updated"), and only for the agent lists and agent details.
      unsub ??= qc.getQueryCache().subscribe((event) => {
        if (event.type !== "updated") return;
        const k = event.query.queryKey[0];
        if (k === LIVE_KEY[0] || k === "agent") for (const l of listeners) l();
      });
      return () => {
        listeners.delete(cb);
        if (listeners.size === 0) {
          unsub?.();
          unsub = undefined;
        }
      };
    },
    seed(ref) {
      const live = qc.getQueryData<AgentSummary[]>(LIVE_KEY);
      const ended = qc.getQueryData<AgentSummary[]>(ENDED_KEY);
      return (
        (live && parentMap(live).get(ref)) ||
        (ended && parentMap(ended).get(ref)) ||
        qc.getQueryData(agentDetailQueryOptions(ref).queryKey)?.agent.session?.parentRef ||
        ref
      );
    },
  };
  STORES.set(qc, store);
  return store;
}

/**
 * The ref an avatar's generated face is seeded from. A session wears its parent's face (design §2.1): the server mirrors
 * the parent's avatar image and colour on the session, but the face itself is drawn here from a ref, so a session known
 * to the live list, the ended list or its own detail (an ended session's page) resolves to its parent's ref; anything
 * else is itself. A plain cache read (it never fetches) off one shared cache subscription, re-rendering only when the
 * resolved ref changes; outside a QueryClient (a bare avatar) every ref is itself. A caller that already knows the
 * parent (`parentRef`, from a session's principal item) passes it, and no cache is read or subscribed to.
 */
export function useAvatarSeed(ref: string, parentRef?: string): string {
  const qc = useContext(QueryClientContext);
  const store = qc && !parentRef ? seedStore(qc) : undefined;
  const get = useCallback(
    () => parentRef ?? (store ? store.seed(ref) : ref),
    [parentRef, store, ref],
  );
  return useSyncExternalStore(store ? store.subscribe : NO_SUBSCRIBE, get, get);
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
