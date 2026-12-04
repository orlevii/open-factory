import { useEffect, useRef, useState } from "react";
import { createInputQueue } from "./desktop-input";
import { platform } from "./device";
import { keyboardDebug } from "./keyboard-debug";
import { KeyboardField } from "./keyboard-toggle";
import { clampCoord, mapPoint } from "./map-point";
import { useKeyboard, useViewport, useZoom } from "./viewport-context";

/**
 * Phone input on the frame (spec §8.3, design 3 and 14, amendment E), while this window drives:
 *
 * - **Tap**: a press and a release (left, one click) at the point mapped through the zoom. It waits out
 *   the double-tap window first, so a double-tap never also clicks.
 * - **Double-tap**: toggles the local zoom, fit ↔ 2.5x at the tapped point. It is never sent.
 * - **Drag**: at fit, `mouse{wheel}` at the grab point, tracking the finger 1:1 (box pixels over the
 *   fit become frame pixels, as a desktop wheel's pixels already are), summed into one wheel per
 *   animation frame and flushed when the finger lifts; zoomed, it pans the local view and sends nothing.
 * - **Long press** (no movement for 500ms) does nothing: no remote right-click, no local menu.
 * - **Pinch and every multi-finger touch** are ignored until all fingers lift (continuous pinch is a
 *   follow-up, §13). `touch-action: none` on the frame keeps the page from zooming or scrolling.
 * - **Cancel**: a cancelled touch sends nothing. A tap's press and release go together, so no remote
 *   button is ever left down.
 *
 * The zoom is the provider's (`useZoom`), shared with the strip's Zoom toggle; a resized box keeps it,
 * pulled back inside the image. Unmounting (leaving the Browser view) forgets what was still queued and
 * puts the zoom back to fit, as the new canvas will be.
 *
 * The touch end's default is prevented, so no emulated mouse events follow (the desktop listeners would
 * click again, and a tap would take focus from the keyboard's field and drop the keyboard).
 *
 * **The phone keyboard on a tapped text field** (browser spec §8.6):
 * - **iPhone** (and `other`): touchstart sends `hit{x, y}`. At touchend, a tap whose answer said
 *   editable focuses the hidden field (iOS raises its keyboard for a focus in `touchend`) before the tap
 *   goes; one that said not editable just goes; with no answer yet it focuses anyway, and the tap's
 *   `focus{editable: false}` blurs it again (the only flash).
 * - **Android**: every tap keeps the hidden field focused (`inputmode="none"`, no keyboard); the tap's
 *   `focus{editable: true}` opens the keyboard, `false` closes it.
 * - A keyboard the Keyboard toggle opened stays up through `focus{editable: false}`.
 */

/** How far a finger may move and still be a tap (CSS px). */
export const TAP_SLOP = 10;
/** A second tap within this long, and this close, of the first is a double-tap. */
export const DOUBLE_TAP_MS = 300;
const DOUBLE_TAP_SLOP = 30;
/** A touch held this long is a long press: it does nothing. */
export const LONG_PRESS_MS = 500;

type Gesture = {
  id: number;
  start: { x: number; y: number };
  last: { x: number; y: number };
  at: number;
  dragging: boolean;
};

export function TouchInput() {
  const { state, actions, meta } = useViewport();
  const driving = state.you === "driver" && state.phase === "driving";
  const live = useRef({ driving, send: actions.send, notify: actions.notify, hit: actions.hit });
  live.current = { driving, send: actions.send, notify: actions.notify, hit: actions.hit };
  const [queue] = useState(() => createInputQueue(live));
  const { toggleAt, panBy, reset, reclamp, ref: zoomRef, liftRef } = useZoom();
  const { boxRef, frameRef, keyboardRef } = meta;
  const { open: openKeyboard, close: closeKeyboard, manual } = useKeyboard();
  /** The answer to the latest `hit`, read at touchend: a new object per answer, cleared on each ask. */
  const hitRef = useRef(state.hit);
  hitRef.current = state.hit;
  /** Drops the gesture in progress and a tap still waiting: set by the listeners' effect. */
  const forget = useRef<() => void>(undefined);

  // The drive ended: nothing it started is sent later, and the view goes back to fit.
  useEffect(() => {
    if (driving) return;
    forget.current?.();
    queue.forget();
    reset();
  }, [driving, queue, reset]);

  // Gone with the frame: a paste still draining stops, and the zoom (on a canvas that goes too) is reset.
  useEffect(
    () => () => {
      queue.forget();
      reset();
    },
    [queue, reset],
  );

  // The tap's focused field: Android raises or drops its keyboard by it; elsewhere a field the tap
  // focused that turned out not to be editable is blurred. A toggle-opened keyboard stays up.
  useEffect(() => {
    if (!state.focus || !live.current.driving) return;
    if (state.focus.editable) {
      if (platform() === "android") openKeyboard("page");
    } else if (!manual.current) closeKeyboard();
  }, [state.focus, openKeyboard, closeKeyboard, manual]);

  useEffect(() => {
    if (state.hit) keyboardDebug.answered();
  }, [state.hit]);

  // A resized box (a rotated phone) keeps the zoom, pulled back inside the image.
  useEffect(() => {
    const box = boxRef.current;
    if (!box || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => reclamp());
    observer.observe(box);
    return () => observer.disconnect();
  }, [boxRef, reclamp]);

  useEffect(() => {
    const box = boxRef.current;
    const canvas = frameRef.current;
    if (!box || !canvas) return;
    let g: Gesture | null = null;
    /** A second finger came down: nothing until every finger is up. */
    let ignored = false;
    let lastTap: { x: number; y: number; at: number } | null = null;
    let pendingTap: ReturnType<typeof setTimeout> | null = null;
    /** The drag's wheel still to send: its deltas summed until the next animation frame. */
    let wheel: { x: number; y: number; deltaX: number; deltaY: number } | null = null;
    let frameAsked = false;
    let raf: number | null = null;
    /** The `hit` answer as touchstart found it: one that differs at touchend is this touch's answer. */
    let hitBefore: typeof hitRef.current;
    let hitAsked = false;
    /** The last tap's touchend focused the field on iOS: a double-tap (a zoom, never sent, so never
     *  answered by a `focus{}`) takes that focus back. */
    let tapFocused = false;

    const frame = () => ({ width: canvas.width, height: canvas.height });
    const point = (x: number, y: number) =>
      mapPoint(x, y, box.getBoundingClientRect(), frame(), zoomRef.current, liftRef.current);
    const fit = () => {
      const r = box.getBoundingClientRect();
      const f = frame();
      return Math.min(r.width / f.width, r.height / f.height);
    };
    const touchOf = (list: TouchList, id: number) => {
      for (let i = 0; i < list.length; i++) if (list[i]?.identifier === id) return list[i];
      return undefined;
    };
    const cancelTap = () => {
      if (pendingTap !== null) clearTimeout(pendingTap);
      pendingTap = null;
    };
    const flushWheel = () => {
      const w = wheel;
      wheel = null;
      if (!w || !live.current.driving) return;
      queue.send({
        type: "mouse",
        event: "wheel",
        x: w.x,
        y: w.y,
        deltaX: clampCoord(w.deltaX),
        deltaY: clampCoord(w.deltaY),
      });
    };
    const onFrame = () => {
      frameAsked = false;
      raf = null;
      flushWheel();
    };
    const dropWheel = () => {
      wheel = null;
      frameAsked = false;
      if (raf !== null) cancelAnimationFrame(raf);
      raf = null;
    };

    const onStart = (e: TouchEvent) => {
      if (!live.current.driving) return;
      if (e.touches.length !== 1) {
        ignored = true;
        g = null;
        return;
      }
      ignored = false;
      const t = e.touches[0] as Touch;
      const p = { x: t.clientX, y: t.clientY };
      g = { id: t.identifier, start: p, last: p, at: Date.now(), dragging: false };
      hitAsked = false;
      if (platform() === "android") return;
      const at = point(p.x, p.y);
      if (!at) return;
      hitBefore = hitRef.current;
      hitAsked = true;
      keyboardDebug.asked();
      live.current.hit(at.x, at.y);
    };
    /** At a tap's touchend, inside the gesture: the hidden field takes focus if the keyboard may be needed. */
    const focusForTap = () => {
      const field = keyboardRef.current;
      if (!field) return;
      if (platform() === "android") {
        if (document.activeElement !== field) field.focus({ preventScroll: true });
        return;
      }
      tapFocused = false;
      if (!hitAsked) return;
      const answer = hitRef.current !== hitBefore ? hitRef.current : undefined;
      keyboardDebug.tap(!answer);
      if (answer?.editable === false || document.activeElement === field) return;
      field.focus({ preventScroll: true });
      tapFocused = true;
    };
    const onMove = (e: TouchEvent) => {
      if (!live.current.driving || ignored || !g) return;
      if (e.touches.length !== 1) {
        ignored = true;
        g = null;
        return;
      }
      const t = touchOf(e.touches, g.id);
      if (!t) return;
      e.preventDefault();
      const p = { x: t.clientX, y: t.clientY };
      if (!g.dragging && Math.hypot(p.x - g.start.x, p.y - g.start.y) <= TAP_SLOP) return;
      g.dragging = true;
      const dx = p.x - g.last.x;
      const dy = p.y - g.last.y;
      g.last = p;
      if (zoomRef.current.scale !== 1) {
        panBy(dx, dy);
        return;
      }
      const at = point(g.start.x, g.start.y);
      const f = fit();
      if (!at || !(f > 0)) return;
      // The finger moves the page with it: up scrolls down.
      if (wheel) {
        wheel.deltaX -= dx / f;
        wheel.deltaY -= dy / f;
      } else wheel = { x: at.x, y: at.y, deltaX: -dx / f, deltaY: -dy / f };
      if (!frameAsked) {
        frameAsked = true;
        raf = requestAnimationFrame(onFrame);
      }
    };
    const onEnd = (e: TouchEvent) => {
      if (!live.current.driving) return;
      e.preventDefault();
      if (ignored) {
        if (e.touches.length === 0) ignored = false;
        return;
      }
      const gesture = g;
      g = null;
      if (wheel) {
        // The rest of the drag goes now, not a frame after the finger lifted.
        if (raf !== null) cancelAnimationFrame(raf);
        raf = null;
        frameAsked = false;
        flushWheel();
      }
      if (!gesture || gesture.dragging) return;
      const now = Date.now();
      if (now - gesture.at >= LONG_PRESS_MS) return;
      const t = touchOf(e.changedTouches, gesture.id);
      const p = t ? { x: t.clientX, y: t.clientY } : gesture.last;
      if (
        lastTap &&
        now - lastTap.at < DOUBLE_TAP_MS &&
        Math.hypot(p.x - lastTap.x, p.y - lastTap.y) <= DOUBLE_TAP_SLOP
      ) {
        cancelTap();
        lastTap = null;
        if (tapFocused && !manual.current) keyboardRef.current?.blur();
        tapFocused = false;
        toggleAt(p);
        return;
      }
      // Mapped now, through the zoom the tap was made at.
      const at = point(p.x, p.y);
      if (at) focusForTap();
      lastTap = { ...p, at: now };
      cancelTap();
      pendingTap = setTimeout(() => {
        pendingTap = null;
        lastTap = null;
        if (!at || !live.current.driving) return;
        const m = { type: "mouse", x: at.x, y: at.y, button: "left", clicks: 1 } as const;
        queue.send({ ...m, event: "press" });
        queue.send({ ...m, event: "release" });
      }, DOUBLE_TAP_MS);
    };
    const onCancel = (e: TouchEvent) => {
      g = null;
      if (e.touches.length === 0) ignored = false;
    };
    forget.current = () => {
      g = null;
      ignored = false;
      lastTap = null;
      cancelTap();
      dropWheel();
    };

    box.addEventListener("touchstart", onStart, { passive: true });
    box.addEventListener("touchmove", onMove, { passive: false });
    box.addEventListener("touchend", onEnd, { passive: false });
    box.addEventListener("touchcancel", onCancel, { passive: true });
    return () => {
      box.removeEventListener("touchstart", onStart);
      box.removeEventListener("touchmove", onMove);
      box.removeEventListener("touchend", onEnd);
      box.removeEventListener("touchcancel", onCancel);
      forget.current?.();
      forget.current = undefined;
    };
  }, [boxRef, frameRef, keyboardRef, manual, zoomRef, liftRef, toggleAt, panBy, queue]);

  return driving ? <KeyboardField queue={queue} live={live} /> : null;
}
