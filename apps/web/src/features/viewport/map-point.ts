import { VIEWPORT_COORD_MAX } from "@open-factory/shared";

/** A wheel delta inside the wire's bound (a NaN goes as 0), so the relay never refuses the message. */
export const clampCoord = (n: number) =>
  Math.max(-VIEWPORT_COORD_MAX, Math.min(VIEWPORT_COORD_MAX, n)) || 0;

/** A local zoom on the frame: the fitted image is drawn `translate(x, y) scale(scale)` from the top-left
 *  of its box (CSS px). Fit is `{scale: 1, x: 0, y: 0}`. */
export type FrameZoom = { scale: number; x: number; y: number };

/**
 * Maps a client point over the frame's box to the remote page's pixels (the frame's own width and
 * height), or null when it falls outside the image: off the box, in the letterbox on either axis, or
 * past the zoomed image's edge.
 *
 * - `rect`: the frame's box on screen, unzoomed (the image is fitted into it, `object-fit: contain`,
 *   centred, so a box of another aspect has bars on two sides).
 * - `zoom`: undone first: the box point is `(client - rect.topLeft - (x, y - liftY)) / scale`.
 * - `liftY`: how far the image is lifted above the phone keyboard (browser spec §8.6), on top of the zoom.
 * - Rounding: the result is the pixel the point is in, `Math.floor`, so it is always an integer in
 *   `[0, width - 1] x [0, height - 1]`; the image's right and bottom edges themselves are outside.
 *
 * Pure: it reads only its arguments.
 */
export function mapPoint(
  clientX: number,
  clientY: number,
  rect: Pick<DOMRect, "left" | "top" | "width" | "height">,
  frame: { width: number; height: number },
  zoom: FrameZoom,
  liftY = 0,
): { x: number; y: number } | null {
  if (!(frame.width > 0 && frame.height > 0 && rect.width > 0 && rect.height > 0)) return null;
  if (!(zoom.scale > 0)) return null;
  const bx = (clientX - rect.left - zoom.x) / zoom.scale;
  const by = (clientY - rect.top - (zoom.y - liftY)) / zoom.scale;
  const fit = Math.min(rect.width / frame.width, rect.height / frame.height);
  const x = (bx - (rect.width - frame.width * fit) / 2) / fit;
  const y = (by - (rect.height - frame.height * fit) / 2) / fit;
  if (!(x >= 0 && y >= 0 && x < frame.width && y < frame.height)) return null;
  return { x: Math.floor(x), y: Math.floor(y) };
}
