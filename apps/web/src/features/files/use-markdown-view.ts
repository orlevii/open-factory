import { useCallback, useSyncExternalStore } from "react";

export type MarkdownView = "rendered" | "source";

const KEY = "of-markdown-view";
const listeners = new Set<() => void>();

function read(): MarkdownView {
  try {
    return localStorage.getItem(KEY) === "source" ? "source" : "rendered";
  } catch {
    return "rendered";
  }
}

// Storage events reach other tabs only; this tab's listeners are told by `write`.
function subscribe(onChange: () => void) {
  listeners.add(onChange);
  const onStorage = (e: StorageEvent) => {
    if (e.key === KEY || e.key === null) onChange();
  };
  window.addEventListener("storage", onStorage);
  return () => {
    listeners.delete(onChange);
    window.removeEventListener("storage", onStorage);
  };
}

function write(v: MarkdownView) {
  try {
    localStorage.setItem(KEY, v);
  } catch {
    // Storage is unavailable: the choice lasts only until reload (the snapshot reads the default).
  }
  for (const l of listeners) l();
}

/** How markdown files show, per browser (localStorage "of-markdown-view"), Rendered by default; synced across tabs. */
export function useMarkdownView(): [MarkdownView, (v: MarkdownView) => void] {
  const view = useSyncExternalStore(subscribe, read, () => "rendered" as const);
  return [view, useCallback((v: MarkdownView) => write(v), [])];
}
