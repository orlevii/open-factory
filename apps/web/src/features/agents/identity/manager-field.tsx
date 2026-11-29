import { FieldShell } from "@/components/field-shell";
import { ManagerCombobox } from "@/features/agents/manager-combobox";
import type { FieldProps, ManagerRef } from "./types";
import { useCanManage } from "./use-can-manage";

export function ManagerField({
  value,
  onChange,
  error,
  readOnly,
  agentRef,
  help,
}: FieldProps<ManagerRef | null> & {
  /** The agent being edited: it and everything under it are never offered (a cycle). Create passes none. */
  agentRef?: string;
  /** A stale note (the saved manager has ended). */
  help?: string;
}) {
  const canManage = useCanManage(agentRef);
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
