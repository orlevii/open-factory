import { Link } from "@tanstack/react-router";
import { AlertCircle, BellOff, Plus, SlidersHorizontal } from "lucide-react";
import { createContext, type ReactNode, use, useRef, useState } from "react";
import { AdaptiveMenuTrigger } from "@/components/ui/adaptive-menu";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { useLongPressMenu } from "@/hooks/use-long-press-menu";
import { cn } from "@/lib/utils";
import { RAIL } from "~/copy.ts";
import type { Workspace } from "~/lib/store.ts";
import type { WorkspaceStatus } from "~/workspaces/provider.tsx";
import { WorkspaceIcon } from "./workspace-icon.tsx";
import { WorkspaceMenu } from "./workspace-menu.tsx";

/** The rail is one toolbar with one tab stop: `active` is the item that has it, `focus` records where focus went. */
export const RailFocusContext = createContext<{ active: string; focus(key: string): void }>({
  active: "",
  focus: () => {},
});

/** What a rail item spreads on its control: its place in the toolbar's roving focus. */
function useRailItem(key: string) {
  const { active, focus } = use(RailFocusContext);
  return { "data-rail-item": "", tabIndex: active === key ? 0 : -1, onFocus: () => focus(key) };
}

const CONTROL =
  "relative grid size-10 place-items-center rounded-xl outline-offset-4 focus-visible:outline-2 focus-visible:outline-(--brand-paper)";

/** The states a tile marks with a chip and 40% opacity (design §2.1, §6). */
export function attentionOf(status: WorkspaceStatus | undefined): string | null {
  switch (status) {
    case "unreachable":
      return RAIL.state.unreachable;
    case "signed-out":
      return RAIL.state.signedOut;
    case "too-old":
    case "needs-newer-app":
      return RAIL.state.needsUpdate;
    case "not-allowed":
      return RAIL.state.notAllowed;
    default:
      return null;
  }
}

const Chip = ({ children }: { children: ReactNode }) => (
  <span
    aria-hidden="true"
    className="pointer-events-none absolute -right-1 -bottom-1 grid size-3.5 place-items-center rounded-full bg-(--rail)"
  >
    {children}
  </span>
);

function Tip({ lines, children }: { lines: string[]; children: ReactNode }) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>{children}</TooltipTrigger>
      <TooltipContent side="right" sideOffset={8} className="flex-col items-start gap-0">
        {lines.map((line, i) => (
          <span key={line} className={i === 0 ? "font-medium" : "opacity-70"}>
            {line}
          </span>
        ))}
      </TooltipContent>
    </Tooltip>
  );
}

type MenuState = { open: boolean; anchor?: { x: number; y: number } | undefined };

/**
 * One workspace's tile. `pending` is the add being signed in to: 60% opacity, no menu (nothing is stored yet, and the
 * trust bar's Cancel ends it).
 */
export function RailTile({
  ws,
  status,
  unread,
  selected,
  showHost,
  pending = false,
  onOpen,
}: {
  ws: Workspace;
  status: WorkspaceStatus | undefined;
  unread: number;
  selected: boolean;
  /** Two workspaces share this name: the tooltip adds the address. */
  showHost: boolean;
  pending?: boolean;
  onOpen(): void;
}) {
  const item = useRailItem(ws.host);
  const button = useRef<HTMLButtonElement>(null);
  const [menu, setMenu] = useState<MenuState>({ open: false });
  // A touch long-press opens the same menu, hung from the press point (design §2.1); its lifting finger opens nothing.
  const longPress = useLongPressMenu();
  const shownMenu: MenuState = longPress.menu.open ? longPress.menu : menu;
  const attention = attentionOf(status);
  const hollow = ws.muted && unread > 0;
  const count = unread > 99 ? "99+" : String(unread);
  const stateLine = attention ?? (ws.muted ? RAIL.state.muted : null);
  const label = [ws.name, ...(ws.muted || unread === 0 ? [] : [RAIL.unread(count)])];
  if (stateLine !== null) label.push(stateLine);
  const lines = [
    ws.name,
    ...(showHost ? [ws.host] : []),
    ...(stateLine === null ? [] : [stateLine]),
  ];

  return (
    <div className="relative" data-longpress-region="" {...(pending ? {} : longPress.press)}>
      {selected ? (
        <span
          aria-hidden="true"
          className="pointer-events-none absolute top-1/2 -left-2 h-5 w-[3px] -translate-y-1/2 rounded-r-sm bg-(--brand-paper)"
        />
      ) : null}
      <Tip lines={lines}>
        <button
          ref={button}
          type="button"
          aria-label={label.join(", ")}
          aria-current={selected ? "page" : undefined}
          {...item}
          onClick={onOpen}
          onContextMenu={
            pending
              ? undefined
              : (e) => {
                  e.preventDefault();
                  // Beside the rail, not at the pointer: the tile stays visible while you choose (design review).
                  setMenu({ open: true });
                }
          }
          onKeyDown={
            pending
              ? undefined
              : (e) => {
                  if (e.key === "ContextMenu" || (e.key === "F10" && e.shiftKey)) {
                    e.preventDefault();
                    setMenu({ open: true });
                  }
                }
          }
          className={cn(
            CONTROL,
            "transition-opacity hover:opacity-100",
            selected
              ? "opacity-100 ring-2 ring-(--brand-paper) ring-offset-2 ring-offset-(--rail)"
              : "opacity-[0.72]",
            pending && !selected && "opacity-60",
            attention !== null && !selected && "opacity-40",
          )}
        >
          <WorkspaceIcon iconUrl={ws.iconUrl} className="size-10" />
          {/* A hairline edge, so the default Fudge tile still reads as a tile on the Fudge rail (light). */}
          <span
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 rounded-[21%] ring-1 ring-(--brand-paper)/12 ring-inset"
          />
        </button>
      </Tip>
      {hollow ? (
        <span
          aria-hidden="true"
          className="pointer-events-none absolute -top-0.5 -right-0.5 size-2 rounded-full bg-transparent ring-2 ring-(--brand-paper) outline-2 outline-(--rail)"
        />
      ) : null}
      {!ws.muted && unread > 0 ? (
        <span
          aria-hidden="true"
          className="pointer-events-none absolute -top-1.5 -right-1.5 grid h-4 min-w-4 place-items-center rounded-full bg-(--brand-paper) px-1 text-[11px] leading-none font-semibold text-(--brand-fudge) tabular-nums outline-2 outline-(--rail)"
        >
          {count}
        </span>
      ) : null}
      {attention !== null ? (
        <Chip>
          <AlertCircle className="size-2.5 text-[oklch(0.7_0.16_15)]" />
        </Chip>
      ) : ws.muted ? (
        <Chip>
          <BellOff className="size-2.5 text-(--brand-paper)/70" />
        </Chip>
      ) : null}
      {pending ? null : (
        <WorkspaceMenu
          host={ws.host}
          open={shownMenu.open}
          anchor={shownMenu.anchor}
          onOpenChange={(open) => {
            if (open) return;
            longPress.menu.onOpenChange(false);
            setMenu((m) => ({ ...m, open: false }));
          }}
          restoreFocus={() => button.current?.focus()}
          sideOffset={8}
        >
          {/* The tile itself opens the workspace, so the menu hangs from a still, hidden trigger over it. */}
          <AdaptiveMenuTrigger asChild>
            <span aria-hidden="true" className="pointer-events-none absolute inset-0" />
          </AdaptiveMenuTrigger>
        </WorkspaceMenu>
      )}
    </div>
  );
}

/** The dashed "+" after the last workspace: a link to the add page. */
export function AddTile() {
  const item = useRailItem("add");
  return (
    <Tip lines={[RAIL.add]}>
      <Link
        to="/add"
        aria-label={RAIL.add}
        {...item}
        className={cn(
          CONTROL,
          "border border-dashed border-(--brand-paper)/40 text-(--brand-paper) hover:bg-(--brand-paper)/10",
        )}
      >
        <Plus aria-hidden="true" className="size-4" />
      </Link>
    </Tip>
  );
}

/**
 * The bottom button. It is also the trigger the app menu hangs from (`...props` carry the menu's trigger props), so
 * the app menu passes this as its trigger.
 */
export function AppSettingsButton(props: React.ComponentProps<"button">) {
  const item = useRailItem("settings");
  return (
    <Tip lines={[RAIL.appSettings]}>
      <button
        type="button"
        aria-label={RAIL.appSettings}
        {...props}
        {...item}
        className={cn(
          CONTROL,
          "text-(--brand-paper) opacity-[0.72] hover:opacity-100",
          props.className,
        )}
      >
        <SlidersHorizontal aria-hidden="true" className="size-5" />
      </button>
    </Tip>
  );
}
