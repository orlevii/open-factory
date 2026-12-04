import { useEffect, useRef, useState } from "react";
import { isLive, useKeyboard, useViewport, useZoom } from "./viewport-context";

/** How far above the keyboard's top the field's bottom ends up, and below the box's top its top stays. */
const KEYBOARD_GAP = 12;
const BOX_GAP = 8;

/**
 * How far to lift the image so the focused field clears the phone keyboard (browser spec §8.6), all in
 * client px: when the field's bottom is below `keyboardTop − 12`, by the difference, capped so its top
 * stays at least 8px below the box's top (a field taller than the room aligns its top there); else 0.
 * Never negative. Pure.
 */
export function liftFor(i: {
  fieldTop: number;
  fieldBottom: number;
  boxTop: number;
  keyboardTop: number;
}): number {
  const limit = i.keyboardTop - KEYBOARD_GAP;
  if (!(i.fieldBottom > limit)) return 0;
  return Math.max(0, Math.min(i.fieldBottom - limit, i.fieldTop - (i.boxTop + BOX_GAP)));
}

const reducedMotion = () =>
  typeof window.matchMedia === "function" &&
  window.matchMedia("(prefers-reduced-motion: reduce)").matches;

/**
 * The lift (browser spec §8.6): the frame box never resizes or moves with the phone keyboard; the image
 * inside it lifts so the focused field clears the keyboard. It recomputes on each `focus{}`, on keyboard
 * geometry changes and on every zoom change (a toggle or a pan), never per keystroke, and goes to 0 on
 * `focus{editable: false}`, the keyboard closing, the drive ending or no source. A change a `focus{}`
 * caused moves in 200ms on `--ease-in-out`; one the keyboard or the zoom caused, and any under reduced
 * motion, is instant. The value goes to the zoom's transform (`setLift`), which `mapPoint` also reads.
 */
export function useKeyboardLift(): { liftY: number } {
  const { state, meta } = useViewport();
  const { boxRef, frameRef } = meta;
  const keyboard = useKeyboard();
  const { ref: zoomRef, setLift, subscribe } = useZoom();
  const [liftY, setLiftY] = useState(0);
  const driving = state.you === "driver" && state.phase === "driving";
  const live = isLive(state);
  const { focus } = state;
  const { up, top: keyboardTop } = keyboard;
  /** The `focus{}` the last computation saw: a new one is the cause that animates. */
  const seen = useRef(focus);

  useEffect(() => {
    const compute = (motion: "animate" | "instant") => {
      let lift = 0;
      const rect = focus?.editable ? focus.rect : undefined;
      const box = boxRef.current?.getBoundingClientRect();
      const canvas = frameRef.current;
      if (driving && live && up && keyboardTop !== null && rect && box && canvas) {
        const fit = Math.min(box.width / canvas.width, box.height / canvas.height);
        if (fit > 0 && Number.isFinite(fit)) {
          const z = zoomRef.current;
          // The field's box in client px: through the fit (centred, letterboxed), then the zoom.
          const imageTop = (box.height - canvas.height * fit) / 2;
          const fieldTop = box.top + z.y + (imageTop + rect.y * fit) * z.scale;
          const fieldBottom = fieldTop + rect.height * fit * z.scale;
          lift = liftFor({ fieldTop, fieldBottom, boxTop: box.top, keyboardTop });
        }
      }
      setLift(lift, motion === "animate" && !reducedMotion() ? "animate" : "instant");
      setLiftY(lift);
    };
    const byFocus = seen.current !== focus;
    seen.current = focus;
    compute(byFocus ? "animate" : "instant");
    return subscribe(() => compute("instant"));
  }, [focus, driving, live, up, keyboardTop, boxRef, frameRef, zoomRef, setLift, subscribe]);

  // Gone with the frame: the next canvas starts unlifted.
  useEffect(() => () => setLift(0, "instant"), [setLift]);

  return { liftY };
}
