import { useEffect, useRef, useState } from "react";
import { createInputQueue } from "./desktop-input";
import { KeyboardField } from "./keyboard-toggle";
import { mapPoint } from "./map-point";
import { useZoom } from "./use-zoom";
import { useViewport } from "./viewport-context";

/**
 * Phone input on the frame (spec §8.3, design 3 and 14, amendment E), while this window drives:
 *
 * - **Tap**: a press and a release (left, one click) at the point mapped through the zoom. It waits out
 *   the double-tap window first, so a double-tap never also clicks.
 * - **Double-tap**: toggles the local zoom, fit ↔ 2.5x at the tapped point. It is never sent.
 * - **Drag**: at fit, `mouse{wheel}` at the grab point, tracking the finger 1:1 (box pixels over the
 *   fit become frame pixels, as a desktop wheel's pixels already are); zoomed, it pans the local view
 *   and sends nothing.
 * - **Long press** (no movement for 500ms) does nothing: no remote right-click, no local menu.
 * - **Pinch and every multi-finger touch** are ignored until all fingers lift (continuous pinch is a
 *   follow-up, §13). `touch-action: none` on the frame keeps the page from zooming or scrolling.
 * - **Cancel**: a cancelled touch sends nothing. A tap's press and release go together, so no remote
 *   button is ever left down.
 *
 * The touch end's default is prevented, so no emulated mouse events follow (the desktop listeners would
 * click again, and a tap would take focus from the keyboard's field and drop the keyboard).
 */

/** How far a finger may move and still be a tap (CSS px). */
export const TAP_SLOP = 10;
/** A second tap within this long, and this close, of the first is a double-tap. */
export const DOUBLE_TAP_MS = 300;
const DOUBLE_TAP_SLOP = 30;
/** A touch held this long is a long press: it does nothing. */
export const LONG_PRESS_MS = 500;
const COORD_MAX = 1e6;
const clampCoord = (n: number) => Math.max(-COORD_MAX, Math.min(COORD_MAX, n)) || 0;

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
  const live = useRef({ driving, send: actions.send, notify: actions.notify });
  live.current = { driving, send: actions.send, notify: actions.notify };
  const [queue] = useState(() => createInputQueue(live));
  const zoom = useZoom();
  const { toggleAt, panBy, reset, ref: zoomRef } = zoom;
  const { boxRef, frameRef } = meta;
  /** Drops the gesture in progress and a tap still waiting: set by the listeners' effect. */
  const forget = useRef<() => void>(undefined);

  // The drive ended: nothing it started is sent later, and the view goes back to fit.
  useEffect(() => {
    if (driving) return;
    forget.current?.();
    queue.forget();
    reset();
  }, [driving, queue, reset]);

  useEffect(() => {
    const box = boxRef.current;
    const canvas = frameRef.current;
    if (!box || !canvas) return;
    let g: Gesture | null = null;
    /** A second finger came down: nothing until every finger is up. */
    let ignored = false;
    let lastTap: { x: number; y: number; at: number } | null = null;
    let pendingTap: ReturnType<typeof setTimeout> | null = null;

    const frame = () => ({ width: canvas.width, height: canvas.height });
    const point = (x: number, y: number) =>
      mapPoint(x, y, box.getBoundingClientRect(), frame(), zoomRef.current);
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
      queue.send({
        type: "mouse",
        event: "wheel",
        x: at.x,
        y: at.y,
        deltaX: clampCoord(-dx / f),
        deltaY: clampCoord(-dy / f),
      });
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
        toggleAt(p);
        return;
      }
      // Mapped now, through the zoom the tap was made at.
      const at = point(p.x, p.y);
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
  }, [boxRef, frameRef, zoomRef, toggleAt, panBy, queue]);

  return driving ? <KeyboardField queue={queue} live={live} /> : null;
}
