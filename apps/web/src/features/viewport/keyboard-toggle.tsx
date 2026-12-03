import type { ViewportInput } from "@open-factory/shared";
import { KeyboardIcon } from "lucide-react";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import type { createInputQueue } from "./desktop-input";
import { agentName, useViewport } from "./viewport-context";

/**
 * The phone keyboard (spec §8.3, design 14). A phone has no key events worth the name: the keyboard
 * types into a field. So the frame holds a hidden field the Keyboard toggle focuses, and every edit to
 * it becomes key pairs for the remote browser and is wiped at once. The field is uncontrolled and its
 * value is cleared after each event: typed text never enters React state, the console, storage, a live
 * region or the DOM.
 *
 * The field is a password field: Android keyboards (Gboard) then commit each character instead of
 * composing words in the field, iOS turns on secure entry, and learning, suggestions and autocorrect
 * stay off. So it is a credential-entry surface with no CJK, emoji-picker or voice IME (composition, if
 * a keyboard still uses it, is a fallback that sends at `compositionend`), and password-manager fill
 * through it is not supported (what an autofill writes straight into it is still sent, then wiped).
 */

type Queue = ReturnType<typeof createInputQueue>;

const BACKSPACE: ViewportInput[] = [
  { type: "key", event: "down", key: "Backspace", code: "Backspace" },
  { type: "key", event: "up", key: "Backspace", code: "Backspace" },
];

/** The text an edit inserts: `data` (Chrome), else its DataTransfer (Safari's paste and replacement). */
const insertedText = (e: InputEvent) => e.data ?? e.dataTransfer?.getData("text/plain") ?? "";

/**
 * How many characters a replacement removes (its target ranges, else the field's own selection), in code
 * points as the remote Backspace counts them: a span the field's text covers is counted with
 * `Array.from`, so an emoji is one; a span past it (the field is usually empty) by its offsets.
 */
function replacedLength(e: InputEvent, field: HTMLInputElement): number {
  const ranges = e.getTargetRanges?.() ?? [];
  const spans: [number, number][] =
    ranges.length > 0
      ? ranges.map((r) => [r.startOffset, r.endOffset])
      : [[field.selectionStart ?? 0, field.selectionEnd ?? 0]];
  return spans.reduce((n, [start, end]) => {
    const units = Math.max(0, end - start);
    const text = field.value.slice(start, end);
    return n + (text.length === units ? Array.from(text).length : units);
  }, 0);
}

/**
 * The hidden field, inside the frame box while this window drives: 1px, `opacity: 0` (never
 * `display: none`, which can't take focus), 16px so iOS doesn't zoom the page into it, and with
 * capitalisation, autocorrect and spellcheck off so a password goes as typed. It is `type="password"`
 * with `autocomplete="off"` and no name or id: keyboards commit per character, and with its value
 * always empty there is nothing for a browser to offer to save.
 *
 * - `insertText`, `insertFromPaste` (and a drop): one key pair per character, through the queue's cap.
 * - `deleteContentBackward`: Backspace. `insertLineBreak`: Enter.
 * - `insertReplacementText`: Backspace for each replaced character, then the new text.
 * - `insertCompositionText`: left to the IME until `compositionend`, which sends the composed text.
 * - Text that lands with no `beforeinput` before it (an autofill writing the value directly) is sent
 *   from the value, through the same cap, then wiped.
 * - Backspace and Enter also come as keydowns: on an empty field no `beforeinput` follows them.
 * - Anything else (word deletes, undo) is dropped: the field has no text to say what they would remove.
 *
 * Losing focus cancels what a paste still had to send, as the desktop frame does.
 */
export function KeyboardField({
  queue,
  live,
}: {
  queue: Queue;
  live: { current: { driving: boolean } };
}) {
  const { meta } = useViewport();
  const { keyboardRef } = meta;
  useEffect(() => {
    const field = keyboardRef.current;
    if (!field) return;
    let composing = false;
    /** The `input` about to fire was already sent from its `beforeinput` (one that couldn't be cancelled). */
    let handled = false;
    const onBeforeInput = (e: InputEvent) => {
      if (e.inputType === "insertCompositionText" || composing) return;
      e.preventDefault();
      handled = !e.defaultPrevented;
      if (live.current.driving)
        switch (e.inputType) {
          case "insertText":
          case "insertFromPaste":
          case "insertFromDrop":
            queue.sendText(insertedText(e));
            break;
          case "insertReplacementText":
            for (let n = replacedLength(e, field); n > 0; n--) queue.sendAll(BACKSPACE);
            queue.sendText(insertedText(e));
            break;
          case "deleteContentBackward":
            queue.sendAll(BACKSPACE);
            break;
          case "insertLineBreak":
          case "insertParagraph":
            queue.sendText("\n");
            break;
        }
      field.value = "";
    };
    // What landed after an uncancellable beforeinput was sent above: only wipe it. What landed with no
    // beforeinput at all (an autofill writing the value) is sent from the value first.
    const onInput = () => {
      if (composing) return;
      if (!handled && field.value !== "" && live.current.driving) queue.sendText(field.value);
      handled = false;
      field.value = "";
    };
    const onCompositionStart = () => {
      composing = true;
    };
    const onCompositionEnd = (e: CompositionEvent) => {
      composing = false;
      if (live.current.driving) queue.sendText(e.data);
      field.value = "";
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.isComposing || e.keyCode === 229) return;
      if (e.key !== "Backspace" && e.key !== "Enter") return;
      e.preventDefault();
      if (!live.current.driving) return;
      if (e.key === "Backspace") queue.sendAll(BACKSPACE);
      else queue.sendText("\n");
    };
    const onBlur = () => queue.cancel();
    field.addEventListener("beforeinput", onBeforeInput);
    field.addEventListener("input", onInput);
    field.addEventListener("compositionstart", onCompositionStart);
    field.addEventListener("compositionend", onCompositionEnd);
    field.addEventListener("keydown", onKeyDown);
    field.addEventListener("blur", onBlur);
    return () => {
      field.removeEventListener("beforeinput", onBeforeInput);
      field.removeEventListener("input", onInput);
      field.removeEventListener("compositionstart", onCompositionStart);
      field.removeEventListener("compositionend", onCompositionEnd);
      field.removeEventListener("keydown", onKeyDown);
      field.removeEventListener("blur", onBlur);
      field.value = "";
    };
  }, [keyboardRef, queue, live]);

  return (
    <input
      ref={keyboardRef}
      type="password"
      autoComplete="off"
      tabIndex={-1}
      aria-label={`Type in ${agentName(meta.agent)}'s browser`}
      autoCapitalize="off"
      autoCorrect="off"
      spellCheck={false}
      className="pointer-events-none absolute top-0 left-0 size-px border-0 p-0 text-[16px] opacity-0"
    />
  );
}

/**
 * The 40px Keyboard toggle (`Viewport.Keyboard`), in the driving strip on a touch screen. It focuses
 * the hidden field inside the tap itself (iOS raises its keyboard only for a focus in the user's
 * gesture) and blurs it to put the keyboard away. `aria-pressed` is whether the field has focus, so it
 * stays true when the keyboard came up some other way and false when the field lost focus. Its label
 * stays "Keyboard": a toggle's name doesn't change with its state. With no source it goes, and so does
 * the keyboard if it was up: there is nothing to type into.
 */
export function KeyboardToggle() {
  const { state, meta } = useViewport();
  const { keyboardRef } = meta;
  const driving = state.you === "driver" && state.phase === "driving";
  const live = state.source === "live";
  const [up, setUp] = useState(false);
  useEffect(() => {
    const field = keyboardRef.current;
    if (driving && !live && field && document.activeElement === field) field.blur();
  }, [driving, live, keyboardRef]);
  useEffect(() => {
    if (!driving) return;
    const field = () => keyboardRef.current;
    const onIn = (e: FocusEvent) => setUp(e.target === field());
    const onOut = (e: FocusEvent) => {
      if (e.target === field()) setUp(false);
    };
    setUp(!!field() && document.activeElement === field());
    document.addEventListener("focusin", onIn);
    document.addEventListener("focusout", onOut);
    return () => {
      document.removeEventListener("focusin", onIn);
      document.removeEventListener("focusout", onOut);
      setUp(false);
    };
  }, [driving, keyboardRef]);
  if (!driving || !live) return null;
  return (
    <Button
      variant="ghost"
      aria-pressed={up}
      // Pressing must not take focus from the field first: that would drop the keyboard, then raise it.
      onMouseDown={(e) => e.preventDefault()}
      onClick={() => {
        const field = keyboardRef.current;
        if (!field) return;
        if (document.activeElement === field) field.blur();
        else field.focus({ preventScroll: true });
      }}
      // Pressed takes the selected fill, as the current view does (a ghost toggle has no other cue).
      className="h-10 aria-pressed:bg-selected aria-pressed:hover:bg-selected"
    >
      <KeyboardIcon aria-hidden />
      Keyboard
    </Button>
  );
}
