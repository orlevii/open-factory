import type { ComponentPropsWithoutRef } from "react";
import { cn } from "@/lib/utils";

/**
 * The working indicator: the logo's two eyes in `--signal`, breathing while an agent works (DESIGN.md
 * "The eyes"). `md` (the default) is 2 × 4px dots with a 2px gap in a fixed 10px slot, for text lines;
 * `badge` is 2 × 3px dots with a 1px gap (a 7 × 3 box), for the avatar badge only. Decorative: the
 * row around it says "working" in words.
 */
export function WorkingEyes({
  size = "md",
  className,
  ...rest
}: Omit<ComponentPropsWithoutRef<"span">, "children"> & { size?: "badge" | "md" }) {
  return (
    <span
      {...rest}
      aria-hidden="true"
      data-working-eyes=""
      data-size={size}
      className={cn("bwn-eyes", className)}
    />
  );
}
