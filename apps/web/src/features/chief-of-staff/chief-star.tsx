import { Star } from "lucide-react";
import { useState } from "react";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { CHIEF_LABEL } from "@/features/chief-of-staff/chief";
import { cn } from "@/lib/utils";

/**
 * The Chief of Staff's badge after its name (design §6): a 12px filled star in muted ink (filled, so it reads as a
 * mark, never as an unset "favourite" toggle), labelled "Chief of Staff". The name before it reads "Penny, Chief of
 * Staff", not run together. With `tip`, the star carries its own tooltip, as the header's lock does: hover on fine
 * pointers, a tap on touch (which then doesn't follow the row's link). Without it, the row's tooltip names the role.
 */
export function ChiefStar({ tip = false, className }: { tip?: boolean; className?: string }) {
  const [open, setOpen] = useState(false);
  const classes = cn("relative inline-flex shrink-0 items-center text-muted-foreground", className);
  const glyph = <Star aria-hidden="true" className="size-3 fill-current" />;
  return (
    <>
      <span className="sr-only">, </span>
      {tip ? (
        <Tooltip open={open} onOpenChange={setOpen}>
          <TooltipTrigger asChild>
            {/* biome-ignore lint/a11y/useKeyWithClickEvents: a touch tap target; the label is already its accessible name */}
            <span
              role="img"
              aria-label={CHIEF_LABEL}
              // No 40px hit area: inside a row link it would take the taps meant for the row.
              className={classes}
              // The trigger's own click closes the tooltip: a tap opens it instead, and stays off the row's link.
              onClick={(e) => {
                e.preventDefault();
                e.stopPropagation();
                setOpen(true);
              }}
            >
              {glyph}
            </span>
          </TooltipTrigger>
          <TooltipContent>{CHIEF_LABEL}</TooltipContent>
        </Tooltip>
      ) : (
        <span role="img" aria-label={CHIEF_LABEL} className={classes}>
          {glyph}
        </span>
      )}
    </>
  );
}
