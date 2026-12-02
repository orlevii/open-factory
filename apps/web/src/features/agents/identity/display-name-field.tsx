import { FormField } from "@/components/form-field";
import { StaticValue } from "./static-value";
import type { FieldProps } from "./types";

export function DisplayNameField({
  value,
  onChange,
  onBlur,
  error,
  readOnly,
  busy,
  help,
}: FieldProps<string> & {
  /** Create: where the value came from ("From backend-dev."). */
  help?: string | undefined;
}) {
  if (readOnly) return <StaticValue label="Display name">{value}</StaticValue>;
  return (
    <FormField
      name="displayName"
      label="Display name"
      error={error}
      value={value}
      help={help}
      onChange={(e) => onChange(e.target.value)}
      onBlur={onBlur}
      readOnly={busy}
      autoComplete="off"
    />
  );
}
