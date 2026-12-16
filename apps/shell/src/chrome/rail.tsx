import { type KeyboardEvent, type ReactNode, useEffect, useRef, useState } from "react";
import { TooltipProvider } from "@/components/ui/tooltip";
import { RAIL } from "~/copy.ts";
import { useWorkspaces } from "~/workspaces/provider.tsx";
import { AddTile, AppSettingsButton, RailFocusContext, RailTile } from "./rail-tile.tsx";

/** The iframe of a workspace's frame (frames/workspace-frame.tsx titles it with the workspace's name). */
function frameOf(host: string): HTMLIFrameElement | null {
  return document.querySelector<HTMLIFrameElement>(`iframe[data-host="${CSS.escape(host)}"]`);
}

/** Puts focus in the current workspace's frame, or reports there is none to take it. */
export function focusFrame(host: string | null): boolean {
  const frame = host === null ? null : frameOf(host);
  if (!frame || frame.hidden) return false;
  frame.focus();
  return true;
}

/**
 * The workspace rail (design §2.1) from 768px: one vertical toolbar with roving focus, a tile per workspace, the
 * pending add as a temporary last tile, the add tile and the app settings button. `appMenu` is the app menu's slot:
 * it replaces the bare settings button (and receives it as its trigger).
 */
export function Rail({ appMenu }: { appMenu?: (trigger: ReactNode) => ReactNode }) {
  const { state, actions } = useWorkspaces();
  const toolbar = useRef<HTMLDivElement>(null);
  const [focused, setFocused] = useState<string | null>(null);
  // Set by choosing a tile: when the workspace is on screen, focus goes into its frame.
  const focusAfterSwitch = useRef<string | null>(null);

  const shown = state.pending === null ? state.workspaces : [...state.workspaces, state.pending];
  const keys = [...shown.map((w) => w.host), "add", "settings"];
  const fallback = state.current !== null && keys.includes(state.current) ? state.current : keys[0];
  const active = focused !== null && keys.includes(focused) ? focused : (fallback ?? "add");

  useEffect(() => {
    if (focusAfterSwitch.current === null || focusAfterSwitch.current !== state.current) return;
    if (focusFrame(state.current)) focusAfterSwitch.current = null;
  });

  const names = new Map<string, number>();
  for (const w of shown) names.set(w.name, (names.get(w.name) ?? 0) + 1);

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    // The menu and its dialog are portaled but still bubble here through React: only the rail's own controls count.
    if (!(e.target instanceof Element) || !e.currentTarget.contains(e.target)) return;
    const items = [...e.currentTarget.querySelectorAll<HTMLElement>("[data-rail-item]")];
    const at = items.indexOf(e.target.closest<HTMLElement>("[data-rail-item]") as HTMLElement);
    if (at < 0) return;
    const to =
      e.key === "ArrowDown"
        ? Math.min(at + 1, items.length - 1)
        : e.key === "ArrowUp"
          ? Math.max(at - 1, 0)
          : e.key === "Home"
            ? 0
            : e.key === "End"
              ? items.length - 1
              : null;
    if (to === null) return;
    e.preventDefault();
    items[to]?.focus();
  };

  return (
    <RailFocusContext value={{ active, focus: setFocused }}>
      <TooltipProvider>
        <div
          ref={toolbar}
          role="toolbar"
          aria-label={RAIL.label}
          aria-orientation="vertical"
          data-rail=""
          onKeyDown={onKeyDown}
          className="flex h-full w-14 shrink-0 flex-col items-center gap-2 bg-(--rail) p-2 [--rail:var(--brand-fudge)] dark:border-r dark:border-border dark:[--rail:var(--sidebar)]"
        >
          {shown.map((ws) => (
            <RailTile
              key={ws.host}
              ws={ws}
              pending={ws.host === state.pending?.host}
              status={state.status[ws.host]}
              unread={state.unread[ws.host] ?? 0}
              selected={ws.host === state.current}
              showHost={(names.get(ws.name) ?? 0) > 1}
              onOpen={() => {
                if (ws.host === state.current) focusFrame(ws.host);
                else {
                  focusAfterSwitch.current = ws.host;
                  actions.open(ws.host);
                }
              }}
            />
          ))}
          <AddTile />
          <div className="mt-auto">
            {appMenu ? appMenu(<AppSettingsButton />) : <AppSettingsButton />}
          </div>
        </div>
      </TooltipProvider>
    </RailFocusContext>
  );
}
