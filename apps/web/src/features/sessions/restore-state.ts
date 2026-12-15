import { useSyncExternalStore } from "react";

/**
 * Where a Restore pressed on the Sessions page stands, by session ref (PL1, S5). A module store, like the lifecycle's
 * latch: it outlives the row and the page, so "Restoring…" is still there on coming back while the resume runs.
 * - `restoring`: the request is out, or (`wake`) it was accepted and the resume is starting: the answer is a status frame
 *   showing the session running, or ended again (`endedAt` is the end the row had when Restore was pressed: a later
 *   one on the list is the resume having failed, even when no frame showed it live in between).
 * - `failed`: the request was refused or didn't arrive.
 * - `again`: an ex-main's resume ended it again.
 */
export type RestoreState =
  | { kind: "restoring"; exMain: boolean; wake: false; endedAt: string | undefined }
  | { kind: "restoring"; exMain: true; wake: true; seenLive: boolean; endedAt: string | undefined }
  | { kind: "failed"; exMain: boolean }
  | { kind: "again" };

const states = new Map<string, RestoreState>();
const listeners = new Set<() => void>();
let version = 0;
const emit = () => {
  version++;
  for (const l of listeners) l();
};
const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => void listeners.delete(l);
};

export function setRestoreState(ref: string, next: RestoreState | undefined): void {
  if (next) states.set(ref, next);
  else if (!states.delete(ref)) return;
  emit();
}
export const getRestoreState = (ref: string): RestoreState | undefined => states.get(ref);

/** Every ref whose resume is being waited for. */
export const wakeRefs = (): [string, Extract<RestoreState, { wake: true }>][] =>
  [...states].filter(
    (e): e is [string, Extract<RestoreState, { wake: true }>] =>
      e[1].kind === "restoring" && e[1].wake,
  );

/** Re-renders on any change, then reads this ref's state. */
export function useRestoreState(ref: string): RestoreState | undefined {
  useSyncExternalStore(subscribe, () => version);
  return states.get(ref);
}
/** The version alone, for a reader of the whole store (the page's watcher). */
export const useRestoreVersion = (): number => useSyncExternalStore(subscribe, () => version);

/** Tests start from nothing. */
export function resetRestoreStates(): void {
  states.clear();
  emit();
}
