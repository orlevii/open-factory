import { type KeyboardEvent, useRef } from "react";

/** One row the tree shows now: folders open or closed, the files and links, in order. */
export type VisibleRow = {
  path: string;
  name: string;
  parent: string;
  isFolder: boolean;
  isOpen: boolean;
};

export type TreeActions = {
  /** Moves focus only: no fetch, no history. */
  focus(path: string): void;
  expand(path: string): void;
  collapse(path: string): void;
  open(path: string): void;
};

const TYPEAHEAD_MS = 500;

/** The tree's keyboard: arrows move focus, Right/Left expand/collapse, Enter opens, typing jumps by name. */
export function useTreeKeys(rows: VisibleRow[], focused: string, actions: TreeActions) {
  const buffer = useRef({ text: "", at: 0 });
  return (e: KeyboardEvent) => {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if ((e.target as HTMLElement).getAttribute("role") !== "treeitem") return;
    const i = rows.findIndex((r) => r.path === focused);
    const row = rows[i];
    if (!row) return;
    const go = (target: VisibleRow | undefined) => {
      e.preventDefault();
      if (target) actions.focus(target.path);
    };
    switch (e.key) {
      case "ArrowDown":
        return go(rows[i + 1]);
      case "ArrowUp":
        return go(rows[i - 1]);
      case "Home":
        return go(rows[0]);
      case "End":
        return go(rows.at(-1));
      case "ArrowRight": {
        e.preventDefault();
        if (!row.isFolder) return;
        if (!row.isOpen) return actions.expand(row.path);
        const child = rows[i + 1];
        if (child?.parent === row.path) actions.focus(child.path);
        return;
      }
      case "ArrowLeft": {
        e.preventDefault();
        if (row.isFolder && row.isOpen) return actions.collapse(row.path);
        const parent = rows.find((r) => r.path === row.parent);
        if (parent) actions.focus(parent.path);
        return;
      }
      case "Enter":
        e.preventDefault();
        return actions.open(row.path);
    }
    if (e.key.length !== 1) return;
    const now = Date.now();
    const b = buffer.current;
    if (e.key === " " && b.text === "") return;
    b.text = now - b.at > TYPEAHEAD_MS ? e.key : b.text + e.key;
    b.at = now;
    const text = b.text.toLowerCase();
    // A repeated single letter cycles; a longer prefix keeps looking from the focused row.
    const from = text.length === 1 ? i + 1 : i;
    const order = [...rows.slice(from), ...rows.slice(0, from)];
    const hit = order.find((r) => r.name.toLowerCase().startsWith(text));
    if (hit) go(hit);
  };
}
