import type { ReactNode } from "react";

/** A profile's display name with its permanent folder name in mono beneath (spec §13.5). The list, editor and
 *  sheet share it; `label` is the display name, as plain text or as the row's link. */
export function ProfileName({ name, label }: { name: string; label: ReactNode }) {
  return (
    <span className="grid min-w-0 gap-0.5">
      <span className="min-w-0 [overflow-wrap:anywhere]">{label}</span>
      <span className="min-w-0 font-mono text-[0.8125rem] text-muted-foreground [overflow-wrap:anywhere]">
        {name}
      </span>
    </span>
  );
}
