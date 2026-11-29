import { FieldShell } from "@/components/field-shell";
import { Switch } from "@/components/ui/switch";
import type { FieldProps } from "./types";

/** Human-only: callers omit it for agent actors and on read-only pages. */
export function ManageOrgField({
  value,
  onChange,
  readOnly,
  handle,
}: Pick<FieldProps<boolean>, "value" | "onChange" | "readOnly"> & { handle: string }) {
  const who = handle ? `@${handle}` : "it";
  return (
    <FieldShell
      name="manageOrg"
      label="Can manage the org"
      help={`Gives ${who} the org tools: create and configure agents, kits and profiles.`}
    >
      {(a) => (
        <Switch
          id={a.id}
          className="justify-self-start"
          checked={value}
          disabled={readOnly}
          aria-describedby={a.describedBy}
          onCheckedChange={onChange}
        />
      )}
    </FieldShell>
  );
}
