import { type RefObject, useCallback, useMemo, useRef, useState } from "react";
import type { FrameZoom } from "./map-point";

/** The one zoom step a double-tap or the Zoom toggle switches to (spec §8.3: fit or 2.5x). */
export const ZOOM_IN = 2.5;
const FIT: FrameZoom = { scale: 1, x: 0, y: 0 };
/** How long a lift a `focus{}` caused takes (browser spec §8.6). */
const LIFT_MS = 200;

type Size = { width: number; height: number };

/**
 * Keeps a zoom on the image: the fitted image (`object-fit: contain`, centred in `box`) scaled by
 * `scale` and moved by `(x, y)` from the box's top-left, as `mapPoint` reads it. On an axis where the
 * zoomed image is wider than the box it never shows past its edges; where it is narrower it is centred.
 * At scale 1 that is always `(0, 0)`. Pure.
 */
export function clampZoom(z: FrameZoom, box: Size, frame: Size): FrameZoom {
  if (!(box.width > 0 && box.height > 0 && frame.width > 0 && frame.height > 0)) return FIT;
  const fit = Math.min(box.width / frame.width, box.height / frame.height);
  const axis = (t: number, size: number, length: number) => {
    const start = (size - length) / 2; // the letterbox before the image, unzoomed
    if (length * z.scale <= size) return (size - length * z.scale) / 2 - start * z.scale;
    return Math.min(-start * z.scale, Math.max(size - (start + length) * z.scale, t));
  };
  return {
    scale: z.scale,
    x: axis(z.x, box.width, frame.width * fit) || 0,
    y: axis(z.y, box.height, frame.height * fit) || 0,
  };
}

/**
 * The frame's local zoom (spec §8.3, amendment E): fit or 2.5x, panned within the image. The provider
 * owns it (`useZoom()` in `viewport-context`), so the strip's Zoom toggle and the frame's touches share
 * one zoom. The zoom lives in a ref and goes straight to the canvas as a CSS transform
 * (`translate(x, y) scale(s)` from its top-left, the convention `mapPoint` undoes); only `scale` is React
 * state. `x` and `y` read the ref, and `ref` is the zoom to hand `mapPoint` with the box's own
 * (untransformed) rect.
 *
 * - `toggleAt(point)`: fit → 2.5x keeping the client `point` where it is; 2.5x → fit.
 * - `toggle()`: the same around the box's centre (the strip's Zoom toggle).
 * - `panBy(dx, dy)`: moves the zoomed image with the finger, clamped to its edges; nothing at fit.
 * - `reclamp()`: pulls the zoom back inside the image after the box resized.
 * - `reset()`: back to fit.
 *
 * **The lift** (browser spec §8.6): `liftY ≥ 0` px the image is moved up by, above the phone keyboard,
 * composed after the zoom (`translate(x, y − liftY) scale(s)`) and never clamped by `clampZoom`.
 * `setLift(y, motion)` sets it (`"animate"`: 200ms on `--ease-in-out`, from where it is, so it can
 * reverse); `liftRef` is the target value, which `mapPoint` subtracts (a tap mid-transition maps with
 * it); `subscribe(fn)` hears every zoom change (a toggle or a pan), so the lift can follow.
 */
export function useZoomState(
  boxRef: RefObject<HTMLDivElement | null>,
  frameRef: RefObject<HTMLCanvasElement | null>,
  /** The agent: another one starts at fit (its view, and so its canvas, is a new one). */
  agentRef: string,
) {
  const ref = useRef<FrameZoom>(FIT);
  const liftRef = useRef(0);
  const listeners = useRef(new Set<() => void>());
  const [scale, setScale] = useState<1 | typeof ZOOM_IN>(1);
  const [zoomRef, setZoomRef] = useState(agentRef);
  if (zoomRef !== agentRef) {
    setZoomRef(agentRef);
    ref.current = FIT;
    setScale(1);
  }

  const sizes = useCallback(() => {
    const box = boxRef.current?.getBoundingClientRect();
    const canvas = frameRef.current;
    if (!box || !canvas) return null;
    return { box, frame: { width: canvas.width, height: canvas.height } };
  }, [boxRef, frameRef]);

  /** Writes the zoom and the lift to the canvas: the one place its transform is set. */
  const apply = useCallback(
    (transition: string) => {
      const canvas = frameRef.current;
      if (!canvas) return;
      const z = ref.current;
      const lift = liftRef.current;
      canvas.style.transformOrigin = "0 0";
      canvas.style.transition = transition;
      canvas.style.transform =
        z.scale === 1 && lift === 0 ? "" : `translate(${z.x}px, ${z.y - lift}px) scale(${z.scale})`;
    },
    [frameRef],
  );

  const set = useCallback(
    (z: FrameZoom) => {
      ref.current = z;
      apply("");
      setScale(z.scale === 1 ? 1 : ZOOM_IN);
      for (const l of listeners.current) l();
    },
    [apply],
  );

  const setLift = useCallback(
    (y: number, motion: "animate" | "instant") => {
      if (liftRef.current === y) return;
      liftRef.current = y;
      apply(motion === "animate" ? `transform ${LIFT_MS}ms var(--ease-in-out)` : "");
    },
    [apply],
  );

  const subscribe = useCallback((fn: () => void) => {
    listeners.current.add(fn);
    return () => {
      listeners.current.delete(fn);
    };
  }, []);

  const toggleAt = useCallback(
    (p: { x: number; y: number }) => {
      if (ref.current.scale !== 1) return set(FIT);
      const s = sizes();
      if (!s) return;
      // The box point under `p` stays under it: b = t + b * scale, with t = 0 at fit.
      const bx = p.x - s.box.left;
      const by = p.y - s.box.top;
      const z = clampZoom(
        { scale: ZOOM_IN, x: bx - bx * ZOOM_IN, y: by - by * ZOOM_IN },
        s.box,
        s.frame,
      );
      if (z !== FIT) set(z);
    },
    [set, sizes],
  );

  const toggle = useCallback(() => {
    const box = boxRef.current?.getBoundingClientRect();
    if (box) toggleAt({ x: box.left + box.width / 2, y: box.top + box.height / 2 });
  }, [boxRef, toggleAt]);

  const panBy = useCallback(
    (dx: number, dy: number) => {
      const z = ref.current;
      const s = sizes();
      if (z.scale === 1 || !s) return;
      set(clampZoom({ scale: z.scale, x: z.x + dx, y: z.y + dy }, s.box, s.frame));
    },
    [set, sizes],
  );

  const reclamp = useCallback(() => {
    const z = ref.current;
    const s = sizes();
    if (z.scale !== 1 && s) set(clampZoom(z, s.box, s.frame));
  }, [set, sizes]);

  const reset = useCallback(() => {
    if (ref.current !== FIT) set(FIT);
  }, [set]);

  return useMemo(
    () => ({
      scale,
      get x() {
        return ref.current.x;
      },
      get y() {
        return ref.current.y;
      },
      ref,
      liftRef,
      setLift,
      subscribe,
      toggleAt,
      toggle,
      panBy,
      reclamp,
      reset,
    }),
    [scale, setLift, subscribe, toggleAt, toggle, panBy, reclamp, reset],
  );
}

export type Zoom = ReturnType<typeof useZoomState>;
