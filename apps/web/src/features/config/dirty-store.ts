import { useSyncExternalStore } from "react";

/**
 * Which agents' Configure pages hold unsaved edits. Save as profile is a sheet on top of the page and reads the saved
 * files, so it needs to say when the page holds more than that (DR12). The page reports; nothing else writes.
 */
const dirty = new Set<string>();
const listeners = new Set<() => void>();

/** The page reports its draft's state; call with `false` when it goes away. */
export function setConfigDirty(agentRef: string, isDirty: boolean) {
  if (dirty.has(agentRef) === isDirty) return;
  if (isDirty) dirty.add(agentRef);
  else dirty.delete(agentRef);
  for (const l of listeners) l();
}

const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => void listeners.delete(l);
};

export const useConfigDirty = (agentRef: string) =>
  useSyncExternalStore(
    subscribe,
    () => dirty.has(agentRef),
    () => false,
  );
