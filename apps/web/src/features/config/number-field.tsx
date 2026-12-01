import type { ReactNode } from "react";
import { FieldShell } from "@/components/field-shell";
import { Input } from "@/components/ui/input";
import { StaticValue } from "@/features/agents/identity";
import { RUN_SETTINGS_COPY } from "./messages";
import { useFieldNote } from "./scope";
import { WrongType } from "./section";
import { readNumber } from "./tolerant";
import { useScalar } from "./use-scalar";

const DIGITS = /^\d+$/;

/**
 * A whole-number setting (spec §12.3): empty removes the key, and the placeholder is what then applies. Only digits
 * are taken, so the draft always holds a number or nothing; the range is checked when the field is left.
 */
export function NumberField({
  field,
  label,
  help,
  unit,
  fallback,
  action,
  onClear,
}: {
  field: "warmWindow";
  label: string;
  help?: string;
  /** The value's unit ("minutes"), after it when shown as text. */
  unit?: string;
  /** What applies when nothing sets it, for the placeholder. */
  fallback?: number;
  action?: ReactNode;
  /** Hears the field emptied (the key removed), so a run-settings row stays open while it is retyped. */
  onClear?: () => void;
}) {
  const { scope, own, set } = useScalar(field);
  const note = useFieldNote(field);
  const r = readNumber(own);
  if (!r.ok) return <WrongType field={field} label={label} />;
  const { fieldErrors, readOnly } = scope.meta;
  if (scope.meta.asText)
    return (
      <StaticValue
        label={label}
        name={field}
        muted={r.value === undefined}
        error={note.error}
        warning={note.warning}
      >
        {r.value === undefined && fallback === undefined
          ? RUN_SETTINGS_COPY.none
          : [r.value ?? fallback, unit].filter((x) => x !== undefined).join(" ")}
      </StaticValue>
    );

  return (
    <FieldShell
      name={field}
      label={label}
      help={help}
      error={note.error}
      warning={note.warning}
      action={action}
    >
      {({ id, describedBy, invalid }) => (
        <Input
          id={id}
          inputMode="numeric"
          autoComplete="off"
          value={r.value === undefined ? "" : String(r.value)}
          placeholder={fallback === undefined ? undefined : String(fallback)}
          readOnly={readOnly}
          aria-describedby={describedBy}
          aria-invalid={invalid || undefined}
          className="max-w-40"
          onChange={(e) => {
            const t = e.target.value.trim();
            if (t !== "" && !DIGITS.test(t)) return;
            fieldErrors.change(field);
            if (t === "") onClear?.();
            set(t === "" ? undefined : Number(t));
          }}
          onBlur={(e) => fieldErrors.blur(field, e)}
        />
      )}
    </FieldShell>
  );
}
