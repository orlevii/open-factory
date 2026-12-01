import { useEffect, useRef, useState } from "react";
import { FormField } from "@/components/form-field";
import { Button } from "@/components/ui/button";
import type { FieldProps } from "./types";

/**
 * The handle. Create: a plain first input. Edit: the line "Handle @dev · Change" opens the input in place; while the
 * value differs from the original it reads "Handle @builder · was @dev". Esc in the input restores the original and
 * returns focus to Change. A new original (a saved rename, its Undo) closes the input: the line shows the handle saved.
 */
export function HandleField({
  value,
  onChange,
  onBlur,
  error,
  readOnly,
  busy,
  mode,
  original,
  autoFocus,
}: FieldProps<string> & { mode: "create" | "edit"; original?: string; autoFocus?: boolean }) {
  const [open, setOpen] = useState(false);
  const [openFor, setOpenFor] = useState(original);
  if (openFor !== original) {
    setOpenFor(original);
    setOpen(false);
  }
  const change = useRef<HTMLButtonElement>(null);
  // Set by Esc: Change takes focus once the line is back. With an error the input stays open (no Change, maybe no
  // render at all), so Esc asks for nothing and the line returning later never takes focus from elsewhere; the first
  // render after a request decides it either way.
  const refocus = useRef(false);
  useEffect(() => {
    if (!refocus.current) return;
    refocus.current = false;
    change.current?.focus();
  });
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
      readOnly={readOnly || busy}
      onChange={(e) => onChange(e.target.value)}
      onBlur={onBlur}
      onKeyDown={(e) => {
        if (mode !== "edit" || e.key !== "Escape") return;
        e.preventDefault();
        e.stopPropagation();
        onChange(original ?? value);
        refocus.current = !error;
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
      <p className="flex flex-wrap items-center gap-x-1 text-[0.8125rem] leading-[1.125rem] text-muted-foreground">
        <span className="min-w-0">
          Handle{" "}
          <b className="font-mono font-normal text-foreground [overflow-wrap:anywhere]">@{value}</b>
          {changed && <span> · was @{original}</span>}
        </span>{" "}
        {!readOnly && !editing && (
          <>
            <span aria-hidden="true">·</span>{" "}
            <Button
              ref={change}
              data-slot="handle-change"
              type="button"
              variant="ghost"
              size="xs"
              inForm
              className="text-[0.8125rem] text-foreground underline underline-offset-4 decoration-muted-foreground hover:decoration-ring"
              // Opening the input doesn't count as leaving the field before it.
              data-skip-validate
              onClick={() => setOpen(true)}
            >
              Change
            </Button>
          </>
        )}
      </p>
      {editing && input}
    </div>
  );
}
