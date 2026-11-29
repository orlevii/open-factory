import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

/** A read-only page's field (DA7): its label and its value as text, never a disabled input. */
export function StaticValue({
  label,
  children,
  mono,
  muted,
}: {
  label: string;
  children: ReactNode;
  mono?: boolean;
  /** An empty value's placeholder ("None"). */
  muted?: boolean;
}) {
  return (
    <dl className="grid gap-1">
      <dt className="text-sm font-medium leading-5">{label}</dt>
      <dd
        className={cn(
          "text-sm leading-5 [overflow-wrap:anywhere]",
          mono && "font-mono",
          muted && "text-muted-foreground",
        )}
      >
        {children}
      </dd>
    </dl>
  );
}
