import { type ReactNode, type Ref, useId } from "react";
import { FieldShell } from "@/components/field-shell";
import { Button } from "@/components/ui/button";
import type { ConfigField } from "./fields";
import { fieldPath } from "./fields";
import { CONFIG_COPY, CONFIG_FIELD_MSG } from "./messages";
import { useConfigScope } from "./scope";

/**
 * One form section (spec §12.2): an h2, then its fields in an I4 `field-stack`. `totals` follow the title on the label
 * line (a capability section's "· 6 · 1 overridden"); `action` sits at the end of it.
 */
export function Section({
  id: sectionId,
  ref,
  title,
  totals,
  action,
  children,
}: {
  /** The section's stable id: the in-page jump's target (`identity`, `run-settings`, …). */
  id?: string;
  ref?: Ref<HTMLElement>;
  title: string;
  totals?: ReactNode;
  action?: ReactNode;
  children: ReactNode;
}) {
  const id = useId();
  return (
    <section id={sectionId} ref={ref} aria-labelledby={id} className="grid gap-3">
      <div className="flex min-h-7 items-center justify-between gap-2">
        <div className="flex min-w-0 flex-wrap items-baseline gap-x-1">
          <h2 id={id} className="text-[0.9375rem] font-medium">
            {title}
          </h2>
          {totals}
        </div>
        {action}
      </div>
      <div className="field-stack">{children}</div>
    </section>
  );
}

/** "Show in Raw JSON" for a field: a ghost link-sized button, only when the page has a Raw tab. */
export function ShowInRaw({ path, describedBy }: { path?: string; describedBy?: string }) {
  const { onShowRaw } = useConfigScope().meta;
  if (!onShowRaw) return null;
  return (
    <Button
      type="button"
      variant="ghost"
      size="sm"
      className="justify-self-start"
      aria-describedby={describedBy}
      onClick={() => onShowRaw({ path })}
    >
      {CONFIG_COPY.showInRaw}
    </Button>
  );
}

/** A field whose value has the wrong type (Raw JSON made it): the note and a jump, never a control that would throw. */
export function WrongType({ field, label }: { field: ConfigField; label: string }) {
  return (
    <FieldShell
      name={field}
      label={label}
      plainLabel
      error={CONFIG_FIELD_MSG.editInRaw}
      below={<ShowInRaw path={fieldPath(field)} describedBy={`field-${field}-error`} />}
    >
      {() => null}
    </FieldShell>
  );
}
