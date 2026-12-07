import { ChevronRight } from "lucide-react";
import { type ReactNode, useId, useState } from "react";
import { IN_FORM } from "@/components/ui/button";
import { cn } from "@/lib/utils";

/**
 * A disclosure for a form's rarely needed fields. `open` is the parent's (derived) state. The chevron turns only
 * when its own button is clicked (DESIGN.md); when `open` becomes true from outside (also after the user folded it)
 * it is set `data-instant`, so nothing animates. `reason` says why it opened itself.
 */
export function MoreOptions({
  open,
  onOpenChange,
  reason,
  summary,
  label = "More options",
  children,
}: {
  open: boolean;
  onOpenChange(open: boolean): void;
  reason?: ReactNode;
  /** A create form's muted line of the defaults the toggle hides: on its own line, never truncated, and the toggle's description. */
  summary?: ReactNode;
  /** The toggle's words: "More options" in a create form; onboarding's step 2 says "Options" (design §4). */
  label?: string;
  children: ReactNode;
}) {
  const id = useId();
  const summaryId = `${id}-summary`;
  // The state the user's last click asked for. It is forgotten once `open` changes to anything else, so a later
  // outside open (a failing submit after a fold) is instant even if it lands back on the clicked state.
  const [clickedFor, setClickedFor] = useState<boolean>();
  const [prevOpen, setPrevOpen] = useState(open);
  if (open !== prevOpen) {
    setPrevOpen(open);
    if (clickedFor !== open) setClickedFor(undefined);
  }
  const clicked = clickedFor === open;
  return (
    <div className="grid gap-4">
      <div className="flex min-w-0 flex-wrap items-center gap-x-2 text-[0.8125rem]">
        <button
          type="button"
          aria-expanded={open}
          aria-controls={open ? id : undefined}
          aria-describedby={summary ? summaryId : undefined}
          data-skip-validate
          onClick={() => {
            setClickedFor(!open);
            onOpenChange(!open);
          }}
          className={cn(
            "-ml-1 inline-flex h-7 items-center gap-1 rounded-md px-1 font-medium text-foreground hover:bg-accent focus-visible:outline-2 focus-visible:outline-ring",
            IN_FORM,
            // The coarse padding would push the chevron off the field edge: the gutter starts it.
            "pointer-coarse:px-1",
          )}
        >
          <ChevronRight
            aria-hidden="true"
            data-slot="more-options-chevron"
            data-instant={open && !clicked ? "" : undefined}
            className={cn(
              "size-4",
              clicked && "transition-transform duration-150",
              open && "rotate-90",
            )}
          />
          {label}
        </button>
        {reason && <span className="text-muted-foreground">{reason}</span>}
        {summary && (
          <p id={summaryId} className="basis-full text-muted-foreground [overflow-wrap:anywhere]">
            {summary}
          </p>
        )}
      </div>
      {open && (
        <div id={id} className="field-stack">
          {children}
        </div>
      )}
    </div>
  );
}
