import { FieldShell } from "@/components/field-shell";
import { ManagerCombobox } from "@/features/agents/manager-combobox";
import type { FieldProps, ManagerRef } from "./types";

export function ManagerField({
  value,
  onChange,
  error,
  readOnly,
  canManage,
  help,
}: FieldProps<ManagerRef | null> & {
  canManage?: (ref: string) => boolean;
  /** A stale note (the saved manager has ended). */
  help?: string;
}) {
  return (
    <FieldShell name="reportsTo" label="Manager" error={error} help={help}>
      {(a) => (
        <ManagerCombobox
          id={a.id}
          aria-label="Manager"
          canManage={canManage}
          value={value ?? ""}
          disabled={readOnly}
          aria-invalid={a.invalid || undefined}
          aria-describedby={a.describedBy}
          onValueChange={onChange}
        />
      )}
    </FieldShell>
  );
}
