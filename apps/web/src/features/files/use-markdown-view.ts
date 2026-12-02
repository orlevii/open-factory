import { useCallback, useSyncExternalStore } from "react";

export type MarkdownView = "rendered" | "source";

const KEY = "of-markdown-view";
const listeners = new Set<() => void>();

// Set when storage can't be written: the choice then lasts until reload.
let fallback: MarkdownView | null = null;

function read(): MarkdownView {
  if (fallback) return fallback;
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
    // Another tab's write is the newer choice.
    if (e.key === KEY || e.key === null) fallback = null;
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
    fallback = null;
  } catch {
    fallback = v;
  }
  for (const l of listeners) l();
}

/** How markdown files show, per browser (localStorage "of-markdown-view"), Rendered by default; synced across tabs. */
export function useMarkdownView(): [MarkdownView, (v: MarkdownView) => void] {
  const view = useSyncExternalStore(subscribe, read, () => "rendered" as const);
  return [view, useCallback((v: MarkdownView) => write(v), [])];
}
