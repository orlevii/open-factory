import { VIEWPORT_NOTE_MAX } from "@open-factory/shared";
import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { handBackNoteId } from "./desktop-input";
import { agentName, useViewport } from "./viewport-context";

/**
 * Hand back, inline (design 12; no dialog): the strip expands in place to a one-line note for the agent.
 * Focus goes to the field, so keys leave the frame. Enter hands back with the note, Esc cancels. The
 * note is at most 500 characters, the wire's limit.
 */
export function StripHandBack({ onCancel, onSent }: { onCancel(): void; onSent(): void }) {
  const { actions, meta } = useViewport();
  const name = agentName(meta.agent);
  // F6 from the frame lands here while the note is open (Hand back is replaced by it).
  const id = handBackNoteId(meta.agent.ref);
  const field = useRef<HTMLInputElement>(null);
  const [note, setNote] = useState("");
  useEffect(() => field.current?.focus(), []);
  return (
    <form
      className="flex min-w-0 flex-1 flex-wrap items-end gap-x-2 gap-y-1"
      onSubmit={(e) => {
        e.preventDefault();
        const text = note.trim().slice(0, VIEWPORT_NOTE_MAX);
        actions.handBack(text === "" ? undefined : text);
        onSent();
      }}
    >
      {/* On a phone the field takes the row and the buttons wrap under it, end-aligned. */}
      <div className="flex min-w-0 flex-1 flex-col gap-1 max-sm:basis-full">
        <label htmlFor={id} className="text-[0.8125rem] font-medium">
          {`Note for ${name} (optional)`}
        </label>
        <Input
          ref={field}
          id={id}
          value={note}
          maxLength={VIEWPORT_NOTE_MAX}
          placeholder="e.g. Logged in"
          aria-describedby={`${id}-reads`}
          onChange={(e) => setNote(e.target.value)}
          onKeyDown={(e) => {
            if (e.key !== "Escape") return;
            e.preventDefault();
            onCancel();
          }}
        />
        <p id={`${id}-reads`} className="text-[0.8125rem] text-muted-foreground">
          {`${name} reads this note.`}
        </p>
      </div>
      <div className="flex shrink-0 gap-2 pb-6 max-sm:ml-auto max-sm:pb-0">
        <Button type="button" variant="ghost" onClick={onCancel}>
          Cancel
        </Button>
        <Button type="submit">Hand back</Button>
      </div>
    </form>
  );
}
