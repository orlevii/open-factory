import { FormField } from "@/components/form-field";
import { StaticValue } from "./static-value";
import type { FieldProps } from "./types";

const DESCRIPTION_HELP = "How others see it. Its instructions are in Persona.";

/** A single line; Enter submits the form. */
export function DescriptionField({
  value,
  onChange,
  onBlur,
  error,
  readOnly,
  busy,
  help = DESCRIPTION_HELP,
  title,
}: FieldProps<string> & {
  help?: string;
  /** The whole text on hover, where a long one may be cut off by the single-line input. */
  title?: string;
}) {
  if (readOnly)
    return (
      <StaticValue label="Description" muted={!value}>
        {value || "None"}
      </StaticValue>
    );
  return (
    <FormField
      name="description"
      label="Description"
      error={error}
      help={help}
      value={value}
      onChange={(e) => onChange(e.target.value)}
      onBlur={onBlur}
      readOnly={busy}
      autoComplete="off"
      title={title}
    />
  );
}
