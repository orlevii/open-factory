import { type RefObject, useEffect, useRef } from "react";
import { parentOf } from "@/features/files/paths";

type Pending = { kind: "heading" } | { kind: "row"; path: string } | { kind: "tree" };

/** A listing item, as opposed to a tree row (both carry `data-path`). */
const LISTING_ITEM = "[data-path]:not([role=treeitem])";

/**
 * Drill layout only: opening a file from its folder moves focus to the file's name; going back up
 * (Up, the browser's Back) returns focus to the row we came from and restores that folder's scroll.
 * Never on the first load. In the tree layout, opening a listing item would leave focus on the body (the link
 * unmounts with the listing), so it goes to the item's row in the tree. Page scroll per folder is kept in a Map
 * because the router doesn't restore scroll.
 */
export function useDrillFocus(body: RefObject<HTMLElement | null>, path: string, drill: boolean) {
  const previous = useRef(path);
  const pending = useRef<Pending | null>(null);
  const scrolls = useRef(new Map<string, number>());
  const current = useRef(path);
  // Whether the last click was on a listing item: that link unmounts with the listing it opened.
  const fromListing = useRef(false);

  useEffect(() => {
    const onScroll = () => scrolls.current.set(current.current, window.scrollY);
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);

  useEffect(() => {
    const root = body.current;
    if (!root) return;
    const onClick = (e: MouseEvent) => {
      fromListing.current = e.target instanceof Element && e.target.closest(LISTING_ITEM) !== null;
    };
    root.addEventListener("click", onClick, true);
    return () => root.removeEventListener("click", onClick, true);
  }, [body]);

  useEffect(() => {
    const from = previous.current;
    previous.current = path;
    current.current = path;
    const opened = fromListing.current;
    if (from !== path) fromListing.current = false;
    if (from === path) pending.current = null;
    else if (!drill) pending.current = opened ? { kind: "tree" } : null;
    else if (parentOf(path) === from) pending.current = { kind: "heading" };
    else if (parentOf(from) === path) pending.current = { kind: "row", path: from };
    else pending.current = null;
  }, [path, drill]);

  // Runs after every render: the target appears once its query has loaded.
  useEffect(() => {
    const want = pending.current;
    const root = body.current;
    if (!want || !root) return;
    if (want.kind === "tree") {
      // Only to rescue focus that fell to the body: anything else the user moved to stays.
      if (document.activeElement && document.activeElement !== document.body) {
        pending.current = null;
        return;
      }
      const row = [...root.querySelectorAll<HTMLElement>("[role=treeitem]")].find(
        (el) => el.dataset.path === path,
      );
      if (!row) return;
      pending.current = null;
      row.focus();
      return;
    }
    if (want.kind === "heading") {
      const heading = root.querySelector<HTMLElement>("h2[tabindex='-1']");
      if (!heading) return;
      pending.current = null;
      heading.focus();
      return;
    }
    const row = [...root.querySelectorAll<HTMLElement>("[data-path]")].find(
      (el) => el.dataset.path === want.path,
    );
    if (!row) return;
    pending.current = null;
    window.scrollTo(0, scrolls.current.get(path) ?? 0);
    row.focus();
  });
}
