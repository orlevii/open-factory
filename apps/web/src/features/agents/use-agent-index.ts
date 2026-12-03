import type { AgentSummary } from "@open-factory/shared";
import { useQuery } from "@tanstack/react-query";
import { useCallback } from "react";
import { usePrincipal } from "@/features/principals/use-principal";
import { agentsListQueryOptions } from "@/features/session/api";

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

/** The agent's current handle for text: the principals cache (a rename patches it at once), else the lists; "…" while neither knows it. */
export function useHandle(ref: string): string {
  const p = usePrincipal(ref).principal;
  const live = useAgent(ref);
  const ended = useEndedAgent(ref);
  return p?.handle ?? (live ?? ended)?.handle ?? "…";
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
