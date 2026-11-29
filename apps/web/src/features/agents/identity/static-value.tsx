import type { ReactNode } from "react";
import { FieldNote } from "@/components/field-note";
import { cn } from "@/lib/utils";

/**
 * A read-only page's field (DA7): its label and its value as text, never a disabled input. Every Configure field
 * renders this on a spawned or archived agent's page. `error` / `warning`: the field's issue, still shown.
 */
export function StaticValue({
  label,
  children,
  mono,
  muted,
  pre,
  name,
  error,
  warning,
}: {
  label: string;
  children: ReactNode;
  mono?: boolean;
  /** An empty value's placeholder ("None"). */
  muted?: boolean;
  /** Multi-line text (the persona): its line breaks kept. */
  pre?: boolean;
  /** The field's name, for its note's id. */
  name?: string;
  error?: string | undefined;
  warning?: string | undefined;
}) {
  return (
    <dl className="grid gap-1">
      <dt className="text-sm font-medium leading-5">{label}</dt>
      <dd
        className={cn(
          "text-sm leading-5 [overflow-wrap:anywhere]",
          mono && "font-mono",
          muted && "text-muted-foreground",
          pre && "whitespace-pre-wrap text-[0.8125rem]",
        )}
      >
        {children}
      </dd>
      {error || warning ? (
        <dd>
          <FieldNote id={`static-${name ?? label}`} error={error} warning={warning} />
        </dd>
      ) : null}
    </dl>
  );
}
