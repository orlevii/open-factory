import { Link } from "@tanstack/react-router";
import { MessageSquare, MoreHorizontal, SquareTerminal } from "lucide-react";
import { createContext, type ReactNode, useContext, useRef } from "react";
import {
  AdaptiveMenu,
  AdaptiveMenuContent,
  AdaptiveMenuItem,
  AdaptiveMenuTrigger,
} from "@/components/ui/adaptive-menu";
import { Button } from "@/components/ui/button";
import { sheetIntent } from "@/features/sheets/sheet-bodies";
import { openSheet } from "@/features/sheets/sheet-store";

const SAVE_LABEL = "Save as profile";
const VIEWS = [
  { to: "/agents/$ref/chat", label: "Chat", Icon: MessageSquare },
  { to: "/agents/$ref/session", label: "Session", Icon: SquareTerminal },
] as const;

/*
 * The Configure header's actions (DA6, DR17, D1). From a 40rem header up: Save as profile (an outline button, a
 * header-level standalone action), then the Chat and Session ghost links. Below it (a phone, or 200% text) all three
 * give way to one ⋯, the row's last item, so nothing is clipped; on phones it is the bottom drawer titled with the
 * agent. The breakpoint is the header's container (`@container` on PageHeader), as the Chat and Session headers do.
 */

/**
 * Save as profile, from a 40rem header up. It reads files, so a spawned or an archived agent's read-only page has it
 * too.
 */
export function SaveAsProfileButton({ agentRef }: { agentRef: string }) {
  return (
    <Button
      type="button"
      variant="outline"
      className="@max-[40rem]:hidden"
      onClick={() => openSheet({ kind: "save-as-profile", agentRef })}
      {...sheetIntent("save-as-profile", { kind: "save-as-profile", agentRef })}
    >
      {SAVE_LABEL}
    </Button>
  );
}

/** The way back to the agent's Chat and Session (ghost links: navigation), from a 40rem header up. */
export function ViewLinks({ agentRef }: { agentRef: string }) {
  return VIEWS.map(({ to, label, Icon }) => (
    <Button key={label} asChild variant="ghost" size="default" className="@max-[40rem]:hidden">
      <Link to={to} params={{ ref: agentRef }}>
        <Icon aria-hidden="true" />
        {label}
      </Link>
    </Button>
  ));
}

/** An item that opens an overlay asks the menu to open it once the menu is gone and focus is back on ⋯. */
const Handoff = createContext<(open: () => void) => void>((open) => open());

/** The ⋯ below a 40rem header: its items are the children, in order (Chat, Session, then Save as profile). */
function HeaderMenuRoot({ name, children }: { name: string; children: ReactNode }) {
  const trigger = useRef<HTMLButtonElement>(null);
  const handoff = useRef<(() => void) | null>(null);
  return (
    <AdaptiveMenu title={name}>
      <AdaptiveMenuTrigger asChild>
        <Button
          ref={trigger}
          variant="ghost"
          size="icon-sm"
          aria-label={`More actions for ${name}`}
          className="@min-[40rem]:hidden"
        >
          <MoreHorizontal aria-hidden="true" />
        </Button>
      </AdaptiveMenuTrigger>
      <AdaptiveMenuContent
        align="end"
        onCloseAutoFocus={(e) => {
          const next = handoff.current;
          if (!next) return;
          handoff.current = null;
          // The sheet opens with focus on ⋯, so it returns there when it closes.
          e.preventDefault();
          trigger.current?.focus();
          next();
        }}
      >
        <Handoff.Provider
          value={(open) => {
            handoff.current = open;
          }}
        >
          {children}
        </Handoff.Provider>
      </AdaptiveMenuContent>
    </AdaptiveMenu>
  );
}

/** Chat and Session as the ⋯'s items. */
function ViewItems({ agentRef }: { agentRef: string }) {
  return VIEWS.map(({ to, label }) => (
    <AdaptiveMenuItem key={label} asChild>
      <Link to={to} params={{ ref: agentRef }}>
        {label}
      </Link>
    </AdaptiveMenuItem>
  ));
}

/** Save as profile as the ⋯'s labelled item, which opens the sheet (the drawer on phones). */
function SaveAsProfileItem({ agentRef }: { agentRef: string }) {
  const handoff = useContext(Handoff);
  return (
    <AdaptiveMenuItem
      opensOverlay
      {...sheetIntent("save-as-profile", { kind: "save-as-profile", agentRef })}
      onSelect={() => handoff(() => openSheet({ kind: "save-as-profile", agentRef }))}
    >
      {SAVE_LABEL}
    </AdaptiveMenuItem>
  );
}

export const HeaderMenu = Object.assign(HeaderMenuRoot, { ViewItems, SaveAsProfileItem });
