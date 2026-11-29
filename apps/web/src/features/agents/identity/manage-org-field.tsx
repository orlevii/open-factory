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
  return (
    <FieldShell
      name="manageOrg"
      label="Can manage the org"
      help={`Gives @${handle} the org tools: create and configure agents, kits and profiles.`}
      describedBy="field-manageOrg-caution"
      below={
        <p id="field-manageOrg-caution" className="-mt-0.5 text-muted-foreground">
          Grant it like admin access, and keep sensitive values in secrets.
        </p>
      }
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
