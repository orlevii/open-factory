import { type RefObject, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { platform } from "./device";
import { keyboardDebug } from "./keyboard-debug";

/** The visual viewport shorter than the window by more than this means the keyboard is up (§8.6). */
export const KEYBOARD_MIN = 120;

type VirtualKeyboard = EventTarget & {
  overlaysContent: boolean;
  boundingRect: DOMRectReadOnly;
  show(): void;
  hide(): void;
};

const virtualKeyboard = (): VirtualKeyboard | undefined =>
  (navigator as Navigator & { virtualKeyboard?: VirtualKeyboard }).virtualKeyboard;

/** The tap's user activation has run out (`show()` would do nothing); false where the browser can't say. */
const activationGone = () =>
  (navigator as Navigator & { userActivation?: { isActive: boolean } }).userActivation?.isActive ===
  false;

/**
 * The phone keyboard while this window drives (browser spec §8.6), one per provider: the frame's touches,
 * the Keyboard toggle and the lift share it.
 *
 * - `up`: the keyboard is actually up. Android: the VirtualKeyboard's `boundingRect` has a height. Else
 *   the visual viewport is shorter than the window by more than 120px; where there is no visual viewport,
 *   the hidden field has focus.
 * - `top`: the keyboard's top edge in client px while it's up, else null.
 * - `open(by)`: Android: `inputmode="text"`, the field focused, then `show()`; elsewhere a focus (which
 *   iOS honours only inside a tap). `by: "toggle"` is the manual override: a later `focus{editable:
 *   false}` doesn't close it (`manual`), only the toggle, the drive ending or the keyboard going down.
 * - `close()`: Android: `inputmode="none"` and `hide()`, the field keeping its focus; elsewhere a blur.
 *
 * On Android the field stays focused with `inputmode="none"` for the whole drive, with
 * `virtualkeyboardpolicy="manual"` and `overlaysContent` on, so focus never raises the keyboard by itself
 * and the keyboard overlays the page. Without the VirtualKeyboard API the field is focused again after
 * the switch, the one way to make the keyboard read a new `inputmode`.
 */
export function usePhoneKeyboardState(
  keyboardRef: RefObject<HTMLInputElement | null>,
  driving: boolean,
) {
  const [geometry, setGeometry] = useState<{ up: boolean; top: number | null }>({
    up: false,
    top: null,
  });
  const manual = useRef(false);

  useEffect(() => {
    if (!driving) return;
    const android = platform() === "android";
    const vk = android ? virtualKeyboard() : undefined;
    const vv = window.visualViewport;
    let up = false;
    const set = (next: { up: boolean; top: number | null }) => {
      // Down again (the toggle, a swipe, the system's own button): the override is over.
      if (up && !next.up) manual.current = false;
      up = next.up;
      setGeometry((g) => (g.up === next.up && g.top === next.top ? g : next));
    };
    const measure = () => {
      if (vk) {
        const r = vk.boundingRect;
        return set(r.height > 0 ? { up: true, top: r.top } : { up: false, top: null });
      }
      if (vv) {
        const shown = vv.height * (vv.scale || 1);
        const isUp = shown < window.innerHeight - KEYBOARD_MIN;
        return set(isUp ? { up: true, top: vv.offsetTop + vv.height } : { up: false, top: null });
      }
      set({
        up: !!keyboardRef.current && document.activeElement === keyboardRef.current,
        top: null,
      });
    };
    const overlaid = vk?.overlaysContent;
    if (vk) vk.overlaysContent = true;
    measure();
    vk?.addEventListener("geometrychange", measure);
    vv?.addEventListener("resize", measure);
    vv?.addEventListener("scroll", measure);
    document.addEventListener("focusin", measure);
    document.addEventListener("focusout", measure);
    return () => {
      vk?.removeEventListener("geometrychange", measure);
      vv?.removeEventListener("resize", measure);
      vv?.removeEventListener("scroll", measure);
      document.removeEventListener("focusin", measure);
      document.removeEventListener("focusout", measure);
      // The drive ended (Hand back among the ways): the keyboard goes with it, override and all.
      if (vk) {
        vk.hide();
        vk.overlaysContent = overlaid ?? false;
      }
      manual.current = false;
      setGeometry({ up: false, top: null });
    };
  }, [driving, keyboardRef]);

  const open = useCallback(
    (by: "toggle" | "page") => {
      const field = keyboardRef.current;
      if (!field) return;
      if (by === "toggle") manual.current = true;
      if (platform() !== "android") {
        field.focus({ preventScroll: true });
        return;
      }
      const focused = document.activeElement === field;
      // A page's focus{} never takes the focus from a field of ours (the address, the paste row).
      if (by === "page" && !focused && document.activeElement !== document.body) return;
      const vk = virtualKeyboard();
      field.inputMode = "text";
      if (vk) {
        if (!focused) field.focus({ preventScroll: true });
        if (by === "page") keyboardDebug.show(activationGone());
        vk.show();
        return;
      }
      if (focused) field.blur();
      field.focus({ preventScroll: true });
    },
    [keyboardRef],
  );

  const close = useCallback(() => {
    manual.current = false;
    const field = keyboardRef.current;
    if (!field) return;
    if (platform() !== "android") {
      if (document.activeElement === field) field.blur();
      return;
    }
    const vk = virtualKeyboard();
    field.inputMode = "none";
    if (vk) {
      vk.hide();
      return;
    }
    if (document.activeElement === field) {
      field.blur();
      field.focus({ preventScroll: true });
    }
  }, [keyboardRef]);

  return useMemo(
    () => ({ up: geometry.up, top: geometry.top, manual, open, close }),
    [geometry, open, close],
  );
}

export type PhoneKeyboard = ReturnType<typeof usePhoneKeyboardState>;
