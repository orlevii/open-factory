import { useLocation, useNavigate } from "@tanstack/react-router";
import { EyeIcon } from "lucide-react";
import { useEffect, useRef } from "react";
import { Button } from "@/components/ui/button";

/** Whether the location state asks the toggle to take focus (the caught-up line's "Show read" link sets it). */
const wantsFocus = (state: unknown): boolean =>
  typeof state === "object" &&
  state !== null &&
  "inboxFocusShowRead" in state &&
  state.inboxFocusShowRead === true;

/**
 * The Inbox's "Show read" toggle: read items come back into the list (`/inbox?read=true`). A push, so Back undoes it;
 * `item` stays. `aria-pressed` is whether read items are shown.
 */
export function ShowReadToggle({ pressed }: { pressed: boolean }) {
  const navigate = useNavigate();
  const ref = useRef<HTMLButtonElement>(null);
  const focus = useLocation({ select: (l) => wantsFocus(l.state) });
  useEffect(() => {
    if (focus) ref.current?.focus();
  }, [focus]);
  return (
    <Button
      ref={ref}
      variant="ghost"
      aria-pressed={pressed}
      onClick={() =>
        void navigate({
          to: "/inbox",
          search: (s: { item?: string | undefined; read?: boolean | undefined }) => ({
            ...s,
            read: pressed ? undefined : true,
          }),
        })
      }
      // Pressed takes the selected fill and medium weight, as the Zoom toggle does.
      className="aria-pressed:bg-selected aria-pressed:font-medium aria-pressed:hover:bg-selected"
    >
      <EyeIcon aria-hidden />
      Show read
    </Button>
  );
}
