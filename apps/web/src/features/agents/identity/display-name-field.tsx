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
  derivedFrom,
}: FieldProps<string> & {
  /** Create: the handle the name derives, shown as the default while the field is empty. */
  derivedFrom?: string;
}) {
  if (readOnly) return <StaticValue label="Display name">{value}</StaticValue>;
  return (
    <FormField
      name="displayName"
      label="Display name"
      error={error}
      value={value}
      placeholder={derivedFrom}
      onChange={(e) => onChange(e.target.value)}
      onBlur={onBlur}
      readOnly={busy}
      autoComplete="off"
    />
  );
}
