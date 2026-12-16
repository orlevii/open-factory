import { type ReactNode, useEffect } from "react";
import { Toaster } from "@/components/ui/toaster";
import { RAIL } from "~/copy.ts";
import { useAutoRetry } from "~/features/states/retry.ts";
import { useWorkspaces } from "~/workspaces/provider.tsx";
import { focusFrame, Rail } from "./rail.tsx";

/** F6 moves between the rail and the frame area (design §2.1). */
function useF6() {
  const { state } = useWorkspaces();
  const { current } = state;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "F6") return;
      const rail = document.querySelector<HTMLElement>("[data-rail]");
      if (!rail || (rail.checkVisibility && !rail.checkVisibility())) return;
      e.preventDefault();
      if (rail.contains(document.activeElement)) {
        if (!focusFrame(current)) document.querySelector<HTMLElement>("main")?.focus();
      } else {
        rail.querySelector<HTMLElement>('[data-rail-item][tabindex="0"]')?.focus();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [current]);
}

/**
 * The shell's one layout: from 768px the rail beside the frames area, below it the frames full screen (the phone
 * switcher and header arrive in the `phone` slot's place, below). `children` (the route outlet and the frames host)
 * are always the same tree at every width, so a frame never moves in the DOM when the window is resized: the rail is
 * hidden by CSS, not left out. With no stored workspace (first run) there is no rail.
 */
export function Layout({ children }: { children: ReactNode }) {
  const { state } = useWorkspaces();
  const hasRail = state.workspaces.length > 0;
  useAutoRetry();
  useF6();
  return (
    <div
      className="flex h-full"
      style={{ "--sidebar-current-width": hasRail ? "3.5rem" : "0px" } as React.CSSProperties}
    >
      {hasRail ? (
        <>
          {/* biome-ignore lint/a11y/useValidAnchor: a skip link; focus is moved by hand so its hash never reaches the router's history */}
          <a
            href="#workspace"
            onClick={(e) => {
              e.preventDefault();
              if (!focusFrame(state.current)) document.getElementById("workspace")?.focus();
            }}
            className="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-50 focus:rounded-md focus:bg-background focus:px-3 focus:py-2 focus:text-sm"
          >
            {RAIL.skip}
          </a>
          <div className="hidden md:block">
            <Rail />
          </div>
        </>
      ) : null}
      {/* Phone: the header and the switcher drawer go here, over the area, in the next change. */}
      <div
        id="workspace"
        tabIndex={-1}
        className="relative min-h-0 min-w-0 flex-1 overflow-y-auto outline-none"
      >
        {children}
      </div>
      <Toaster />
    </div>
  );
}
