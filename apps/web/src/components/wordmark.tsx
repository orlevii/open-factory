import {
  type Hood,
  LOCKUP,
  LOCKUP_REVERSED,
  LOCKUP_VIEWBOX,
  SMALL,
  SMALL_REVERSED,
  SMALL_VIEWBOX,
  WORDMARK,
} from "@/components/brand-paths";
import { cn } from "@/lib/utils";

/* The geometry is from brand/ via brand-paths.ts; see brand/BRAND-GUIDELINES.md. */

/** The hood and its two eyes. */
function HoodShape({ hood, fill, eyeFill }: { hood: Hood; fill: string; eyeFill: string }) {
  return (
    <>
      <path fill={fill} d={hood.d} />
      {hood.eyes.map((eye, i) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: a hood always has exactly two eyes, in fixed order; cx can repeat.
        <circle key={i} fill={eyeFill} cx={eye.cx} cy={eye.cy} r={eye.r} />
      ))}
    </>
  );
}

const WORDMARK_TRANSFORM = `translate(${WORDMARK.x} 0)`;

// The drawings never change, so they are built once here and a render rebuilds no paths.
const MARK_DRAWINGS = (
  <>
    <svg viewBox={SMALL_VIEWBOX} aria-hidden="true" className="size-full dark:hidden">
      <HoodShape hood={SMALL} fill="var(--brand-fudge)" eyeFill="var(--brand-fudge)" />
    </svg>
    <svg viewBox={SMALL_VIEWBOX} aria-hidden="true" className="hidden size-full dark:block">
      <HoodShape hood={SMALL_REVERSED} fill="var(--brand-caramel)" eyeFill="var(--brand-paper)" />
    </svg>
  </>
);

// One colour: every shape follows the text colour, so a system notice's mark is never caramel.
const SYSTEM_MARK_DRAWINGS = (
  <>
    <svg viewBox={SMALL_VIEWBOX} aria-hidden="true" className="size-full dark:hidden">
      <HoodShape hood={SMALL} fill="currentColor" eyeFill="currentColor" />
    </svg>
    <svg viewBox={SMALL_VIEWBOX} aria-hidden="true" className="hidden size-full dark:block">
      <HoodShape hood={SMALL_REVERSED} fill="currentColor" eyeFill="currentColor" />
    </svg>
  </>
);

const WORDMARK_DRAWINGS = (
  <>
    <svg viewBox={LOCKUP_VIEWBOX} aria-hidden="true" className="h-full w-auto dark:hidden">
      <HoodShape hood={LOCKUP} fill="var(--brand-fudge)" eyeFill="var(--brand-fudge)" />
      <path fill="var(--brand-fudge)" transform={WORDMARK_TRANSFORM} d={WORDMARK.d} />
    </svg>
    <svg viewBox={LOCKUP_VIEWBOX} aria-hidden="true" className="hidden h-full w-auto dark:block">
      <HoodShape hood={LOCKUP_REVERSED} fill="var(--brand-caramel)" eyeFill="var(--brand-paper)" />
      <path fill="var(--brand-paper)" transform={WORDMARK_TRANSFORM} d={WORDMARK.d} />
    </svg>
  </>
);

// The hood and both eyes rest in the track colour (the face is an open hole, so the unlit eyes stay
// visible); each eye's light sits on top in the signal, a UI colour, never --brand-caramel.
const LOADING_DRAWING = (
  <>
    <HoodShape hood={SMALL} fill="var(--mark-track)" eyeFill="var(--mark-track)" />
    {SMALL.eyes.map((eye, i) => (
      <circle
        // biome-ignore lint/suspicious/noArrayIndexKey: a hood always has exactly two eyes, in fixed order; cx can repeat.
        key={i}
        className="bwn-eye-light"
        fill="var(--signal)"
        cx={eye.cx}
        cy={eye.cy}
        r={eye.r}
        style={i === 1 ? { animationDelay: "0.18s" } : undefined}
      />
    ))}
  </>
);

/** The small symbol. Light and dark masters are separate drawings, so the theme swaps the drawing.
 *  Decorative by default; pass a label when it stands alone as a link. */
export function Mark({ className, label }: { className?: string; label?: string }) {
  const a11y = label ? { role: "img", "aria-label": label } : { "aria-hidden": true };
  return (
    <span {...a11y} className={cn("inline-flex shrink-0", className)}>
      {MARK_DRAWINGS}
    </span>
  );
}

/** The small symbol in the surrounding text colour, for a Brownie system notice. Decorative: the
 *  sender's name beside it is the label. */
export function SystemMark({ className }: { className?: string }) {
  return (
    <span aria-hidden="true" className={cn("inline-flex shrink-0", className)}>
      {SYSTEM_MARK_DRAWINGS}
    </span>
  );
}

/** The pending-screen mark: a quiet hood whose eyes light in the signal, left then right.
 *  Reduced motion shows them lit and still. */
export function LoadingMark({ className }: { className?: string }) {
  return (
    <svg viewBox={SMALL_VIEWBOX} aria-hidden="true" className={cn("shrink-0", className)}>
      {LOADING_DRAWING}
    </svg>
  );
}

/** The horizontal lockup. Light and dark masters are separate drawings, so the theme swaps the
 *  drawing, never the colours of one. Height sets the size. */
export function Wordmark({ className }: { className?: string }) {
  return (
    <span
      role="img"
      aria-label="Brownie"
      className={cn("inline-flex h-[29px] shrink-0", className)}
    >
      {WORDMARK_DRAWINGS}
    </span>
  );
}
