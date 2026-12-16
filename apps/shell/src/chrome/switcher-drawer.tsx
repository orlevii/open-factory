import { Link } from "@tanstack/react-router";
import { BellOff, Check, MoreHorizontal, Plus, X } from "lucide-react";
import { type ReactNode, useRef } from "react";
import { AdaptiveMenuTrigger } from "@/components/ui/adaptive-menu";
import {
  Drawer,
  DrawerClose,
  DrawerContent,
  DrawerHeader,
  DrawerTitle,
} from "@/components/ui/drawer";
import { cn } from "@/lib/utils";
import { RAIL, SWITCHER } from "~/copy.ts";
import type { Workspace } from "~/lib/store.ts";
import { useWorkspaces, type WorkspaceStatus } from "~/workspaces/provider.tsx";
import { focusShown } from "./focus.ts";
import { attentionOf } from "./rail-tile.tsx";
import { WorkspaceIcon } from "./workspace-icon.tsx";
import { WorkspaceMenu } from "./workspace-menu.tsx";

/** The footer rows are 48px; Task 11's app menu rows (Notifications, Theme, Install) use the same row. */
export const FOOTER_ROW =
  "flex min-h-12 w-full items-center gap-3 px-4 text-left text-sm outline-offset-[-2px] hover:bg-muted";

/** The footer rows' leading icon: 16px, muted. */
export const FOOTER_ICON = "size-4 shrink-0 text-muted-foreground";

function Row({
  ws,
  status,
  unread,
  current,
  showHost,
  onOpen,
}: {
  ws: Workspace;
  status: WorkspaceStatus | undefined;
  unread: number;
  current: boolean;
  /** Two workspaces share this name: the address line tells them apart (and the row grows to 64px). */
  showHost: boolean;
  onOpen(): void;
}) {
  // Muted is part of the row's name, as on the rail's tile (the BellOff alone is hidden from assistive technology).
  const state = attentionOf(status) ?? (ws.muted ? RAIL.state.muted : null);
  const unreachable = attentionOf(status) !== null;
  return (
    <li className="flex items-center">
      <button
        type="button"
        aria-current={current ? "true" : undefined}
        onClick={onOpen}
        className={cn(
          "flex min-w-0 flex-1 items-center gap-3 py-2 pl-4 text-left outline-offset-[-2px] hover:bg-muted",
          showHost ? "min-h-16" : "min-h-14",
        )}
      >
        <WorkspaceIcon
          iconUrl={ws.iconUrl}
          className={cn("size-10", unreachable && "opacity-50")}
        />
        <span className="min-w-0 flex-1">
          <span className="block truncate font-heading text-[0.9375rem] leading-5 font-semibold">
            {ws.name}
            {state === null ? null : (
              <span className="font-normal text-muted-foreground"> · {state}</span>
            )}
          </span>
          {showHost ? (
            <span className="block truncate text-[0.8125rem] leading-5 text-muted-foreground">
              {ws.host}
            </span>
          ) : null}
        </span>
        {ws.muted ? (
          <BellOff aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
        ) : unread > 0 ? (
          <span className="shrink-0 text-sm text-muted-foreground tabular-nums">
            <span className="sr-only">{RAIL.unread(unread > 99 ? "99+" : String(unread))}</span>
            <span aria-hidden="true">{unread > 99 ? "99+" : unread}</span>
          </span>
        ) : null}
        {current ? <Check aria-hidden="true" className="size-4 shrink-0" /> : null}
      </button>
      <WorkspaceMenu host={ws.host}>
        <AdaptiveMenuTrigger asChild>
          <button
            type="button"
            aria-label={`${RAIL.moreActions}, ${ws.name}`}
            className="mr-1 grid size-10 shrink-0 place-items-center rounded-md hover:bg-muted"
          >
            <MoreHorizontal aria-hidden="true" className="size-4" />
          </button>
        </AdaptiveMenuTrigger>
      </WorkspaceMenu>
    </li>
  );
}

/**
 * The phone's workspace switcher (design §3.3): a bottom drawer over the frames. Opened by the phone header and by the
 * current frame's `open-switcher` (the provider's `switcherOpen`). A row switches to that workspace and closes; the
 * frames are never remounted (the drawer is a sibling of the frames area), and focus goes into the workspace's frame.
 *
 * `appMenuItems` is the slot for the app menu's rows (Notifications, Theme, Install app), drawn under Add a server in
 * the same 48px rows.
 */
export function SwitcherDrawer({ appMenuItems }: { appMenuItems?: ReactNode }) {
  const { state, actions } = useWorkspaces();
  // Set by a row, so the drawer's close lands focus in the frame instead of where the drawer was opened from.
  const toFrame = useRef(false);
  const names = new Map<string, number>();
  for (const w of state.workspaces) names.set(w.name, (names.get(w.name) ?? 0) + 1);
  const close = () => actions.setSwitcherOpen(false);

  return (
    <Drawer open={state.switcherOpen} onOpenChange={actions.setSwitcherOpen}>
      <DrawerContent
        aria-describedby={undefined}
        onCloseAutoFocus={(e) => {
          // Only the close a row caused: a later one (✕, Escape, Add) returns focus to the opener.
          if (!toFrame.current) return;
          toFrame.current = false;
          e.preventDefault();
          focusShown();
        }}
      >
        <DrawerHeader className="items-center">
          <DrawerTitle>{RAIL.label}</DrawerTitle>
          <DrawerClose
            aria-label={SWITCHER.close}
            className="grid size-10 shrink-0 place-items-center rounded-md hover:bg-muted"
          >
            <X aria-hidden="true" className="size-4" />
          </DrawerClose>
        </DrawerHeader>
        <div className="min-h-0 flex-1 overflow-y-auto">
          <ul>
            {state.workspaces.map((ws) => (
              <Row
                key={ws.host}
                ws={ws}
                status={state.status[ws.host]}
                unread={state.unread[ws.host] ?? 0}
                current={ws.host === state.current}
                showHost={(names.get(ws.name) ?? 0) > 1}
                onOpen={() => {
                  toFrame.current = true;
                  actions.open(ws.host);
                  close();
                }}
              />
            ))}
          </ul>
          <div className="border-t">
            <Link to="/add" onClick={close} className={FOOTER_ROW}>
              <Plus aria-hidden="true" className={FOOTER_ICON} />
              {RAIL.add}
            </Link>
            {appMenuItems}
          </div>
        </div>
      </DrawerContent>
    </Drawer>
  );
}
