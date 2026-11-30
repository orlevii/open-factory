import { type RefObject, useLayoutEffect, useState } from "react";

export const DRILL_BELOW_REM = 46;

/**
 * Whether the page is too narrow for the tree beside the pane. The only decider of that switch (no CSS
 * container query): measured before paint (always the content-box width: padding excluded), then on every resize, against the root font size so larger text drills sooner.
 */
export function useDrill(ref: RefObject<HTMLElement | null>): boolean {
  const [drill, setDrill] = useState(false);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const decide = (width: number) => {
      const rem = Number.parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
      setDrill(width < DRILL_BELOW_REM * rem);
    };
    const cs = getComputedStyle(el);
    decide(
      el.clientWidth -
        Number.parseFloat(cs.paddingLeft || "0") -
        Number.parseFloat(cs.paddingRight || "0"),
    );
    const observer = new ResizeObserver((entries) => {
      const last = entries.at(-1);
      if (last) decide(last.contentRect.width);
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, [ref]);
  return drill;
}
