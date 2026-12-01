import type { ReactNode } from "react";

/** The pane column: bounded by the page, so what it holds scrolls inside it (its strip and footer stay put). */
export function Pane({ children }: { children: ReactNode }) {
  return <div className="flex min-h-0 min-w-0 flex-1 flex-col">{children}</div>;
}

/** The part of a pane that scrolls on its own (a listing, an image); the drill layout remembers its position per folder. */
export function PaneScroll({ children }: { children: ReactNode }) {
  return (
    <div data-pane-scroll className="min-h-0 flex-1 overflow-y-auto">
      {children}
    </div>
  );
}
