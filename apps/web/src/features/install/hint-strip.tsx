import { type ReactNode, useState } from "react";

/**
 * The one-line suggestion row shared by the install and notify hints (docs/designs/pwa-ux.md §1, §3).
 * On the page ground, no box, no icon, no close, no animation. It draws no rule of its own: the
 * negative margins cancel the page body's top padding (12px to the header rule) and the parent grid gap so the list's top hairline sits right under it.
 */
function Root({ children }: { children: ReactNode }) {
  return (
    <section
      aria-label="Suggestion"
      className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 -mt-3 -mb-4 pt-0 pb-3"
    >
      {children}
    </section>
  );
}

/**
 * `inset` puts the text on the grid of what sits under the strip: the rows' text (pl-5: dot column and gap)
 * or a standalone line such as the empty line, which also has the rows' own px-2 (pl-7).
 */
function Text({ children, inset = "rows" }: { children: ReactNode; inset?: "rows" | "line" }) {
  return (
    <p
      className={`min-w-48 flex-1 text-[0.8125rem] text-muted-foreground ${inset === "line" ? "pl-7" : "pl-5"}`}
    >
      {children}
    </p>
  );
}

function Actions({ children }: { children: ReactNode }) {
  return <div className="ml-auto flex items-center gap-2">{children}</div>;
}

export const HintStrip = { Root, Text, Actions };

/**
 * Whether a hint is due, decided once on the first render and kept for this mount: a strip that
 * becomes due later never appears under a row the reader is already on.
 */
export function useFirstPaintHint(due: () => boolean): boolean {
  const [latched] = useState(due);
  return latched;
}
