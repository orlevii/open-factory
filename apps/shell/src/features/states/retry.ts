import { useEffect, useRef } from "react";
import { useWorkspaces } from "~/workspaces/provider.tsx";

/** Unreachable retries after 5 s, 15 s and 60 s, then every 5 minutes (design §6). */
export const retryDelays = [5_000, 15_000, 60_000] as const;
export const RETRY_FOREVER_MS = 300_000;

export const delayFor = (attempt: number): number => retryDelays[attempt] ?? RETRY_FOREVER_MS;

/**
 * Calls `retry` on the schedule, and at once when the device comes back online (which restarts the schedule).
 * Returns what stops it. A retry that is still running is waited for before the next is scheduled.
 */
export function startRetries(retry: () => Promise<unknown> | undefined): () => void {
  let attempt = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let stopped = false;
  let runs = 0;
  const schedule = () => {
    timer = setTimeout(run, delayFor(attempt++));
  };
  const run = () => {
    clearTimeout(timer);
    const mine = ++runs;
    Promise.resolve(retry())
      .catch(() => {})
      .finally(() => {
        // A newer run (an `online`) owns the schedule now.
        if (!stopped && mine === runs) schedule();
      });
  };
  const onOnline = () => {
    attempt = 0;
    run();
  };
  window.addEventListener("online", onOnline);
  schedule();
  return () => {
    stopped = true;
    clearTimeout(timer);
    window.removeEventListener("online", onOnline);
  };
}

/**
 * Retries discovery for every workspace whose status is `unreachable`, on screen or not (the rail marks them all),
 * each on its own schedule, which starts when it turns unreachable and stops when it leaves that status. One
 * schedule per host, however often the list changes.
 */
export function useAutoRetry() {
  const { state, actions } = useWorkspaces();
  const hosts = Object.keys(state.status)
    .filter((host) => state.status[host] === "unreachable")
    .sort()
    .join("\n");
  // The latest `recheck`, so a running schedule never calls a stale one.
  const recheck = useRef(actions.recheck);
  useEffect(() => {
    recheck.current = actions.recheck;
  });
  const running = useRef(new Map<string, () => void>());
  useEffect(() => {
    const want = new Set(hosts === "" ? [] : hosts.split("\n"));
    for (const [host, stop] of running.current) {
      if (want.has(host)) continue;
      stop();
      running.current.delete(host);
    }
    for (const host of want) {
      if (!running.current.has(host)) {
        running.current.set(
          host,
          startRetries(() => recheck.current(host)),
        );
      }
    }
  }, [hosts]);
  useEffect(() => {
    const all = running.current;
    return () => {
      for (const stop of all.values()) stop();
      all.clear();
    };
  }, []);
}
