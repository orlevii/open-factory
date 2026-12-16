import { useRouterState } from "@tanstack/react-router";
import { type ReactNode, useEffect } from "react";
import { Toaster } from "@/components/ui/toaster";
import { RAIL } from "~/copy.ts";
import { useAutoRetry } from "~/features/states/retry.ts";
import { PHONE_QUERY } from "~/lib/phone.ts";
import { useSystemThemeSync } from "~/lib/theme.ts";
import { useBadgeAndTitle, useUnreadPolling } from "~/lib/unread.ts";
import { AddToHomeDrawer } from "~/push/add-to-home-drawer.tsx";
import { NotificationsSheet } from "~/push/notifications-sheet.tsx";
import { NotifyStrip } from "~/push/notify-strip.tsx";
import { useWorkspaces } from "~/workspaces/provider.tsx";
import { AppMenu, AppMenuRows } from "./app-menu.tsx";
import { focusFrame, focusWorkspaceArea } from "./focus.ts";
import { PhoneHeader, usePhoneHeader } from "./phone-header.tsx";
import { Rail } from "./rail.tsx";
import { RemoveConfirmProvider } from "./remove-confirm.tsx";
import { SwitcherDrawer } from "./switcher-drawer.tsx";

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
        if (!focusFrame(current)) focusWorkspaceArea();
      } else {
        rail.querySelector<HTMLElement>('[data-rail-item][tabindex="0"]')?.focus();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [current]);
}

/** The drawer is the phone's switcher: it closes when the viewport grows to the rail's width (768px). */
function useCloseDrawerOnDesktop() {
  const { actions } = useWorkspaces();
  const { setSwitcherOpen } = actions;
  useEffect(() => {
    if (typeof window.matchMedia !== "function") return;
    const phone = window.matchMedia(PHONE_QUERY);
    const onChange = () => {
      if (!phone.matches) setSwitcherOpen(false);
    };
    phone.addEventListener("change", onChange);
    return () => phone.removeEventListener("change", onChange);
  }, [setSwitcherOpen]);
}

/**
 * The shell's one layout: from 768px the rail beside the frames area; below it the frames full screen, under the 48px
 * phone header where there is no server sidebar to host the switcher (phone-header.tsx), and the one switcher drawer
 * over everything. `children` (the route outlet and the frames host)
 * are always the same tree at every width, so a frame never moves in the DOM when the window is resized: the rail is
 * hidden by CSS, not left out. With no stored workspace (first run) there is no rail.
 */
export function Layout({ children }: { children: ReactNode }) {
  const { state } = useWorkspaces();
  const hasRail = state.workspaces.length > 0;
  // The notify strip waits for a workspace on screen that has signed in (design §7.2).
  const here = state.workspaces.find((w) => w.host === state.current);
  const signedIn = here !== undefined && state.status[here.host] === "ready";
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  const header = usePhoneHeader(pathname);
  useAutoRetry();
  useF6();
  useCloseDrawerOnDesktop();
  useSystemThemeSync();
  useUnreadPolling();
  useBadgeAndTitle();
  return (
    <RemoveConfirmProvider>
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
                if (!focusFrame(state.current)) focusWorkspaceArea();
              }}
              className="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-50 focus:rounded-md focus:bg-background focus:px-3 focus:py-2 focus:text-sm"
            >
              {RAIL.skip}
            </a>
            <div className="hidden md:block">
              <Rail appMenu={(trigger) => <AppMenu trigger={trigger} />} />
            </div>
          </>
        ) : null}
        <div className="flex min-h-0 min-w-0 flex-1 flex-col">
          {header ? <PhoneHeader host={header.host} /> : null}
          {signedIn ? <NotifyStrip workspaceName={here.name} /> : null}
          <div
            id="workspace"
            tabIndex={-1}
            className="relative min-h-0 min-w-0 flex-1 overflow-y-auto outline-none"
          >
            {children}
          </div>
        </div>
        <SwitcherDrawer appMenuItems={<AppMenuRows />} />
        <NotificationsSheet />
        <AddToHomeDrawer />
        <Toaster />
      </div>
    </RemoveConfirmProvider>
  );
}
