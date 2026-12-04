import type { ReactNode } from "react";
import { isLive, useViewport } from "./viewport-context";

/**
 * The browser plate (browser spec §8.2, design B9): one `rounded-lg` plate with a `rule` edge, the chrome
 * bar above the frame. The chrome bar sits on the plate; the frame's letterbox is `steel-deep` as before.
 * The plate exists in every state, so the frame never moves when the browser wakes.
 */
export function Plate({ children }: { children: ReactNode }) {
  return (
    <div className="flex flex-col overflow-hidden rounded-lg border border-border bg-card">
      {children}
    </div>
  );
}

/**
 * The chrome bar: the tab row, a `rule` and the address row (32 + 1 + 32px; on a phone one 40px row).
 * Its height is fixed: with no live browser it is empty but keeps it, so the frame below never shifts.
 */
export function ChromeBar({ children }: { children: ReactNode }) {
  const { state } = useViewport();
  return (
    <div
      data-browser-chrome=""
      className="flex h-[4.0625rem] shrink-0 flex-col border-b border-border max-md:h-10"
    >
      {isLive(state) && !state.gaveUp && children}
    </div>
  );
}

/** The frame's letterbox: `steel-deep` / `night-rail` around a fitted image. */
export function PlateFrame({ children }: { children: ReactNode }) {
  return <div className="bg-sidebar">{children}</div>;
}
