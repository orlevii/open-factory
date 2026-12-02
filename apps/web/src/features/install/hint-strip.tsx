import { type ReactNode, useState } from "react";

/**
 * The one-line suggestion row shared by the install and notify hints (docs/designs/pwa-ux.md §1, §3).
 * On the page ground, no box, no icon, no close, no animation. Over rows it draws no rule of its own: the
 * negative margins cancel the page body's top padding (12px to the header rule) and the parent grid gap so
 * the list's top hairline sits right under it. `ruled`: nothing below supplies that hairline (an empty
 * Inbox), so the strip draws its own and keeps the gap, leaving the next line one gap-4 below the rule.
 */
function Root({ children, ruled }: { children: ReactNode; ruled?: boolean }) {
  return (
    <section
      aria-label="Suggestion"
      className={`flex flex-wrap items-center justify-between gap-x-4 gap-y-2 -mt-3 pt-0 pb-3 ${ruled ? "border-b border-border" : "-mb-4"}`}
    >
      {children}
    </section>
  );
}

/** The text sits at the rows' text (pl-5: dot column and gap); lines standing alone in the list do too. */
function Text({ children }: { children: ReactNode }) {
  return <p className="min-w-48 flex-1 pl-5 text-[0.8125rem] text-muted-foreground">{children}</p>;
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
