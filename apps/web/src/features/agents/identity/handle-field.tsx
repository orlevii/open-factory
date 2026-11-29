import { useState } from "react";
import { FormField } from "@/components/form-field";
import { IN_FORM } from "@/components/ui/button";
import type { FieldProps } from "./types";

/**
 * The handle. Create: a plain first input. Edit: the line "Handle @dev · Change" opens the input in place; while the
 * value differs from the original it reads "Handle @builder · was @dev", and Esc in the input restores the original.
 */
export function HandleField({
  value,
  onChange,
  onBlur,
  error,
  readOnly,
  mode,
  original,
  autoFocus,
}: FieldProps<string> & { mode: "create" | "edit"; original?: string; autoFocus?: boolean }) {
  const [open, setOpen] = useState(false);
  const input = (
    <FormField
      name="handle"
      label="Handle"
      prefix="@"
      autoComplete="off"
      spellCheck={false}
      className="font-mono"
      autoFocus={autoFocus ?? mode === "edit"}
      error={error}
      value={value}
      readOnly={readOnly}
      onChange={(e) => onChange(e.target.value)}
      onBlur={onBlur}
      onKeyDown={(e) => {
        if (mode !== "edit" || e.key !== "Escape") return;
        e.preventDefault();
        e.stopPropagation();
        onChange(original ?? value);
        setOpen(false);
      }}
    />
  );
  if (mode === "create") return input;
  const changed = original !== undefined && value !== original;
  // An error opens the input: a closed line would hide it. A read-only page keeps the line: the value as text.
  const editing = !readOnly && (open || Boolean(error));
  return (
    <div className="grid gap-2">
      <p className="flex flex-wrap items-center gap-x-1 text-[13px] text-muted-foreground">
        <span className="min-w-0">
          Handle{" "}
          <b className="font-mono font-normal text-foreground [overflow-wrap:anywhere]">@{value}</b>
          {changed && <span> · was @{original}</span>}
        </span>{" "}
        {!readOnly && !editing && (
          <>
            <span aria-hidden="true">·</span>{" "}
            <button
              type="button"
              className={`shrink-0 whitespace-nowrap underline underline-offset-2 hover:text-foreground ${IN_FORM}`}
              // Opening the input doesn't count as leaving the field before it.
              data-skip-validate
              onClick={() => setOpen(true)}
            >
              Change
            </button>
          </>
        )}
      </p>
      {editing && input}
    </div>
  );
}
