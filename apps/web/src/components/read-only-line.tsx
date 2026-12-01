import type { ReactNode } from "react";

/**
 * A choice with one possible value is never a control (DESIGN "Forms"): it reads as one muted line,
 * "Harness · Claude Code". The value is plain Geist, never mono, never coloured.
 */
export function ReadOnlyLine({ label, children }: { label: string; children: ReactNode }) {
  return (
    <p
      data-field=""
      className="min-h-7 text-sm leading-7 text-muted-foreground [overflow-wrap:anywhere]"
    >
      {label} · {children}
    </p>
  );
}
