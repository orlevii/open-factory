import { type RefObject, useEffect, useRef } from "react";
import { parentOf } from "@/features/files/paths";

type Pending = { kind: "heading" } | { kind: "row"; path: string };

/**
 * Drill layout only: opening a file from its folder moves focus to the file's name; going back up
 * (Up, the browser's Back) returns focus to the row we came from and restores that folder's scroll.
 * Never on the first load, and never in the tree layout. Page scroll per folder is kept in a Map
 * because the router doesn't restore scroll.
 */
export function useDrillFocus(body: RefObject<HTMLElement | null>, path: string, drill: boolean) {
  const previous = useRef(path);
  const pending = useRef<Pending | null>(null);
  const scrolls = useRef(new Map<string, number>());
  const current = useRef(path);

  useEffect(() => {
    const onScroll = () => scrolls.current.set(current.current, window.scrollY);
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);

  useEffect(() => {
    const from = previous.current;
    previous.current = path;
    current.current = path;
    if (from === path || !drill) pending.current = null;
    else if (parentOf(path) === from) pending.current = { kind: "heading" };
    else if (parentOf(from) === path) pending.current = { kind: "row", path: from };
    else pending.current = null;
  }, [path, drill]);

  // Runs after every render: the target appears once its query has loaded.
  useEffect(() => {
    const want = pending.current;
    const root = body.current;
    if (!want || !root) return;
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
