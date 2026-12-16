import { useEffect } from "react";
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

/** Retries the workspace's discovery while its status is `unreachable`; stops when the status leaves it. */
export function useAutoRetry(host: string | null) {
  const { state, actions } = useWorkspaces();
  const unreachable = host !== null && state.status[host] === "unreachable";
  const { recheck } = actions;
  useEffect(() => {
    if (!unreachable || host === null) return;
    return startRetries(() => recheck(host));
  }, [unreachable, host, recheck]);
}
