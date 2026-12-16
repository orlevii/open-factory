import { SMALL_REVERSED, SMALL_VIEWBOX } from "@/components/brand-paths";
import { cn } from "@/lib/utils";

/**
 * The default team icon: the Brownie mark on a Fudge tile (the brand's own tile colour, `--brand-fudge`). One tile
 * wherever a team shows an icon and has none of its own; `className` sets the corner radius for the size.
 */
export function DefaultIcon({ size, className }: { size: number; className?: string }) {
  return (
    <span
      aria-hidden="true"
      // A fixed box: percentage padding on the svg itself resolves against the parent's width, not the icon's.
      style={{ width: size, height: size, padding: size * 0.15 }}
      className={cn("block shrink-0 bg-(--brand-fudge)", className)}
    >
      <svg viewBox={SMALL_VIEWBOX} aria-hidden="true" className="block size-full">
        <path fill="var(--brand-caramel)" d={SMALL_REVERSED.d} />
        {SMALL_REVERSED.eyes.map((eye) => (
          <circle
            key={`${eye.cx}-${eye.cy}`}
            fill="var(--brand-paper)"
            cx={eye.cx}
            cy={eye.cy}
            r={eye.r}
          />
        ))}
      </svg>
    </span>
  );
}
