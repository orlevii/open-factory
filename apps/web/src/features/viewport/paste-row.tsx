import { useEffect, useId } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { usePaste } from "./paste-button";

/**
 * The phone's paste fallback (browser spec §8.6, design B5): when the clipboard can't be read, the strip
 * expands in place, as the inline hand-back does, to a 40px "Paste here" field (16px, empty, focused),
 * a ghost Cancel on the field's row (as the phone's address edit), and the muted "Long-press the field
 * and choose Paste.". The field's `paste` (or an
 * `insertFromPaste` with no `paste` before it) sends one `paste{text}` and wipes the field; the row
 * collapses to "Pasted · <time>". Esc or Cancel collapses it. The field is uncontrolled, with no name and
 * autocomplete off: the text is never kept or shown.
 */
export function PasteRow() {
  const { state, actions, meta } = usePaste();
  const { open } = state;
  const { fieldRef } = meta;
  const id = useId();
  useEffect(() => {
    const field = fieldRef.current;
    if (!open || !field) return;
    if (document.activeElement !== field) field.focus();
    const onPaste = (e: ClipboardEvent) => {
      e.preventDefault();
      field.value = "";
      actions.send(e.clipboardData?.getData("text/plain") ?? "");
    };
    const onBeforeInput = (e: InputEvent) => {
      if (e.inputType !== "insertFromPaste") return;
      e.preventDefault();
      field.value = "";
      actions.send(e.data ?? e.dataTransfer?.getData("text/plain") ?? "");
    };
    field.addEventListener("paste", onPaste);
    field.addEventListener("beforeinput", onBeforeInput);
    return () => {
      field.removeEventListener("paste", onPaste);
      field.removeEventListener("beforeinput", onBeforeInput);
      field.value = "";
    };
  }, [open, fieldRef, actions]);
  if (!open) return null;
  return (
    <div className="flex min-w-0 basis-full flex-col gap-1">
      <label htmlFor={id} className="text-[0.8125rem] font-medium">
        Paste here
      </label>
      {/* The field's row, as the phone's address edit: the field, then a ghost Cancel. */}
      <div className="flex min-w-0 items-center gap-2">
        <Input
          ref={fieldRef}
          id={id}
          type="text"
          autoComplete="off"
          aria-describedby={`${id}-how`}
          onKeyDown={(e) => {
            if (e.key !== "Escape") return;
            e.preventDefault();
            actions.close();
          }}
          className="h-10 min-w-0 flex-1 text-base pointer-coarse:h-10"
        />
        <Button
          type="button"
          variant="ghost"
          // Pressing Cancel mustn't blur the field first (and drop the phone's keyboard mid-tap).
          onMouseDown={(e) => e.preventDefault()}
          // A tap (detail > 0) returns focus without a ring; Enter or Space on Cancel keeps it.
          onClick={(e) => actions.close({ ring: e.detail === 0 })}
          className="shrink-0"
        >
          Cancel
        </Button>
      </div>
      <p id={`${id}-how`} className="text-[0.8125rem] text-muted-foreground">
        Long-press the field and choose Paste.
      </p>
    </div>
  );
}
