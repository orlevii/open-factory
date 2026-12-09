import type { ReactNode } from "react";

/**
 * A choice with one possible value is never a control (DESIGN "Forms"): it reads as one muted line,
 * "Harness · Claude Code". The value is plain Geist, never mono, never coloured.
 */
export function ReadOnlyLine({
  label,
  children,
  describedBy,
}: {
  label: string;
  children: ReactNode;
  /** The id of a note that explains the line. */
  describedBy?: string | undefined;
}) {
  return (
    <p
      aria-describedby={describedBy}
      className="min-h-7 py-1 text-sm leading-5 text-muted-foreground [overflow-wrap:anywhere]"
    >
      {label} · {children}
    </p>
  );
}
