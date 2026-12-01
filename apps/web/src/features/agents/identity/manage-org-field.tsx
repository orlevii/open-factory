import { useId } from "react";
import { FieldNote, noteDescribedBy } from "@/components/field-note";
import { Checkbox } from "@/components/ui/checkbox";
import { StaticValue } from "./static-value";
import type { FieldProps } from "./types";

/** Which agent the note speaks of: Create has no handle to track, Configure names the agent. */
export type ManageOrgVariant = { kind: "create" } | { kind: "configure"; handle: string };

/** The one note: what it grants, then the caution, as one paragraph. */
export const manageOrgNote = (v: ManageOrgVariant) =>
  `Gives ${v.kind === "create" ? "this agent" : `@${v.handle}`} the org tools: create and configure agents, kits and profiles. Grant it like admin access.`;

/**
 * "Can manage the org": a checkbox (a choice, graphite when checked) with its label beside it and one note under it.
 * Human-only: callers omit it for agent actors. A read-only page shows its value as text. Its ids are its own
 * (`useId`), so two on one page (a sheet over the page) never share a label or a note.
 */
export function ManageOrgField({
  value,
  onChange,
  readOnly,
  busy,
  variant,
}: Pick<FieldProps<boolean>, "value" | "onChange" | "readOnly" | "busy"> & {
  variant: ManageOrgVariant;
}) {
  const id = `field-manageOrg-${useId()}`;
  if (readOnly) return <StaticValue label="Can manage the org">{value ? "On" : "Off"}</StaticValue>;
  const help = manageOrgNote(variant);
  return (
    <div data-field="" className="grid min-w-0 gap-1.5">
      <div className="flex min-h-7 items-center gap-2">
        <Checkbox
          id={id}
          name="manageOrg"
          checked={value}
          aria-describedby={noteDescribedBy(id, { help })}
          aria-readonly={busy || undefined}
          onCheckedChange={(c) => {
            if (!busy) onChange(c === true);
          }}
        />
        <label htmlFor={id} className="text-[0.8125rem] font-medium leading-none">
          Can manage the org
        </label>
      </div>
      <FieldNote id={id} help={help} />
    </div>
  );
}
