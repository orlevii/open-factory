import { FormField } from "@/components/form-field";
import type { FieldProps } from "./types";

const DESCRIPTION_HELP = "How others see it. Its instructions are in Persona.";

/** A single line; Enter submits the form. */
export function DescriptionField({
  value,
  onChange,
  onBlur,
  error,
  readOnly,
  help = DESCRIPTION_HELP,
}: FieldProps<string> & { help?: string }) {
  return (
    <FormField
      name="description"
      label="Description"
      error={error}
      help={help}
      value={value}
      readOnly={readOnly}
      onChange={(e) => onChange(e.target.value)}
      onBlur={onBlur}
      autoComplete="off"
    />
  );
}
