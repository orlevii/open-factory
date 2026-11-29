import { MoreHorizontal } from "lucide-react";
import { useRef } from "react";
import {
  AdaptiveMenu,
  AdaptiveMenuContent,
  AdaptiveMenuItem,
  AdaptiveMenuTrigger,
} from "@/components/ui/adaptive-menu";
import { Button } from "@/components/ui/button";
import { sheetIntent } from "@/features/sheets/sheet-bodies";
import { openSheet } from "@/features/sheets/sheet-store";

const LABEL = "Save as profile";

/**
 * Save as profile in the Configure header (DR17): an outline button, a header-level standalone action. Below a 40rem
 * header (a phone, or 200% text) it gives way to `SaveAsProfileMenu`'s ⋯. It reads files, so a spawned or an archived
 * agent's read-only page has it too.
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
      {LABEL}
    </Button>
  );
}

/** The header's ⋯ below a 40rem header: Save as profile as a labelled item, which opens the sheet (the drawer on phones). */
export function SaveAsProfileMenu({ agentRef, name }: { agentRef: string; name: string }) {
  const trigger = useRef<HTMLButtonElement>(null);
  // The sheet opens once the menu has gone and focus is back on ⋯, so the sheet returns it there when it closes.
  const handoff = useRef(false);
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
          if (!handoff.current) return;
          handoff.current = false;
          e.preventDefault();
          trigger.current?.focus();
          openSheet({ kind: "save-as-profile", agentRef });
        }}
      >
        <AdaptiveMenuItem
          opensOverlay
          {...sheetIntent("save-as-profile", { kind: "save-as-profile", agentRef })}
          onSelect={() => {
            handoff.current = true;
          }}
        >
          {LABEL}
        </AdaptiveMenuItem>
      </AdaptiveMenuContent>
    </AdaptiveMenu>
  );
}
