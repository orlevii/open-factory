import { FormField } from "@/components/form-field";
import type { FieldProps } from "./types";

export function DisplayNameField({
  value,
  onChange,
  onBlur,
  error,
  readOnly,
  derivedFrom,
}: FieldProps<string> & {
  /** Create: the handle the name derives, shown as the default while the field is empty. */
  derivedFrom?: string;
}) {
  return (
    <FormField
      name="displayName"
      label="Display name"
      error={error}
      value={value}
      placeholder={derivedFrom}
      readOnly={readOnly}
      onChange={(e) => onChange(e.target.value)}
      onBlur={onBlur}
      autoComplete="off"
    />
  );
}
