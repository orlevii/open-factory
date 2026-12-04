import { VIEWPORT_PASTE_MAX } from "@open-factory/shared";
import { type RefObject, useEffect, useLayoutEffect } from "react";
import { keysHintId } from "./desktop-input";
import { agentName, useViewport } from "./viewport-context";

/**
 * Pasted text cut to the wire's `paste` limit (UTF-16 units), never inside a surrogate pair. `cut` says
 * whether anything was left out.
 */
export function cutPaste(text: string): { text: string; cut: boolean } {
  if (text.length <= VIEWPORT_PASTE_MAX) return { text, cut: false };
  let end = VIEWPORT_PASTE_MAX;
  const last = text.charCodeAt(end - 1);
  if (last >= 0xd800 && last <= 0xdbff) end -= 1;
  return { text: text.slice(0, end), cut: true };
}

/**
 * The desktop paste sink (browser spec §8.5, design B4, A9): while this window drives with a fine
 * pointer, a visually hidden `textarea` inside the frame's box holds focus on the frame's behalf, so a
 * native ⌘V / Ctrl+V has an editable target and fires `paste` (with no editable focus the browser never
 * fires it). It carries the frame's name, role description and hint, and is never `aria-hidden`: a
 * focused element must not be. The box's focus moves into it (`DesktopInput`), and the frame's ring
 * follows `focus-within`.
 *
 * - Keys are the frame's: they bubble to the box, whose key handler sends them and prevents their
 *   default, so nothing is typed into the field.
 * - `paste` sends one `paste{text}` of the clipboard's plain text, cut at the wire's limit with the
 *   strip's notice when cut, and the field is cleared. The text goes nowhere else.
 * - Safari's `beforepaste` is cancelled, so its Paste stays enabled.
 * - What lands in the field anyway (an IME's composition) is wiped, never sent or kept.
 * - Mounted while the box has focus, it takes it; unmounted while it has focus (the drive ended, the
 *   browser went), focus goes back to the box first, so the strip can move it on as it does for the box.
 */
export function PasteSink({ field }: { field: RefObject<HTMLTextAreaElement | null> }) {
  const { actions, meta } = useViewport();
  const { boxRef } = meta;
  useLayoutEffect(() => {
    const el = field.current;
    const box = boxRef.current;
    if (el && box && document.activeElement === box) el.focus({ preventScroll: true });
    return () => {
      if (!el || document.activeElement !== el) return;
      // Not this field any more: the box's focus handler must not send focus back into it.
      field.current = null;
      box?.focus({ preventScroll: true });
    };
  }, [field, boxRef]);
  useEffect(() => {
    const el = field.current;
    if (!el) return;
    const onPaste = (e: ClipboardEvent) => {
      e.preventDefault();
      e.stopPropagation();
      el.value = "";
      const { text, cut } = cutPaste(e.clipboardData?.getData("text/plain") ?? "");
      if (text === "") return;
      actions.paste(text);
      if (cut) actions.notify({ kind: "paste_truncated", max: VIEWPORT_PASTE_MAX });
    };
    const onBeforePaste = (e: Event) => e.preventDefault();
    const wipe = (e: Event) => {
      if (!(e as InputEvent).isComposing) el.value = "";
    };
    const onCompositionEnd = () => {
      el.value = "";
    };
    el.addEventListener("paste", onPaste);
    el.addEventListener("beforepaste", onBeforePaste);
    el.addEventListener("input", wipe);
    el.addEventListener("compositionend", onCompositionEnd);
    return () => {
      el.removeEventListener("paste", onPaste);
      el.removeEventListener("beforepaste", onBeforePaste);
      el.removeEventListener("input", wipe);
      el.removeEventListener("compositionend", onCompositionEnd);
      el.value = "";
    };
  }, [field, actions]);
  return (
    <textarea
      ref={field}
      tabIndex={-1}
      aria-label={`${agentName(meta.agent)}'s browser`}
      aria-roledescription="remote browser"
      aria-describedby={keysHintId(meta.agent.ref)}
      autoComplete="off"
      autoCorrect="off"
      spellCheck={false}
      className="sr-only resize-none"
    />
  );
}
