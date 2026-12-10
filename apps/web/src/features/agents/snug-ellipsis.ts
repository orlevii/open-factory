import { type RefObject, useLayoutEffect } from "react";

/**
 * The blank a CSS ellipsis leaves at the end of its box. The box's width comes from the layout, not its text; the
 * browser keeps the whole glyphs that fit with the ellipsis and leaves the rest of the box empty (up to about a glyph).
 * `prefix(n)` is the width of the first `n` characters. Rounded down, so whatever is moved into it never overlaps.
 */
export function ellipsisSlack(
  box: number,
  ellipsis: number,
  prefix: (n: number) => number,
  length: number,
): number {
  if (box < ellipsis) return 0;
  // The longest prefix that fits with the ellipsis: widths only grow with n.
  let lo = 0;
  let hi = length;
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    if (prefix(mid) + ellipsis <= box) lo = mid;
    else hi = mid - 1;
  }
  return Math.max(0, Math.floor(box - prefix(lo) - ellipsis));
}

let canvas: HTMLCanvasElement | undefined;
const ellipsisWidths = new Map<string, number>();

function ellipsisWidth(el: HTMLElement): number | undefined {
  const cs = getComputedStyle(el);
  const font = `${cs.fontStyle} ${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`;
  const known = ellipsisWidths.get(font);
  if (known !== undefined) return known;
  canvas ??= document.createElement("canvas");
  const ctx = canvas.getContext("2d");
  if (!ctx) return undefined;
  ctx.font = font;
  const w = ctx.measureText("…").width;
  ellipsisWidths.set(font, w);
  return w;
}

/** Moves `tail` back over the blank `head`'s ellipsis leaves (none when the head fits). Layout-free: a transform. */
function snug(head: HTMLElement, tail: HTMLElement) {
  const text = head.firstChild;
  const box = head.clientWidth;
  const ellipsis =
    text instanceof Text && head.scrollWidth > box && getComputedStyle(head).direction !== "rtl"
      ? ellipsisWidth(head)
      : undefined;
  let slack = 0;
  if (text instanceof Text && ellipsis !== undefined) {
    const range = document.createRange();
    slack = ellipsisSlack(
      box,
      ellipsis,
      (n) => {
        range.setStart(text, 0);
        range.setEnd(text, n);
        return range.getBoundingClientRect().width;
      },
      text.length,
    );
  }
  tail.style.transform = slack ? `translateX(-${slack}px)` : "";
}

/**
 * Keeps a truncated head's ellipsis against its tail. The head's box is the width the flex row gives it, which the
 * ellipsis rarely fills; the tail, moved by a transform, closes the gap without changing the layout it is measured in.
 */
export function useSnugEllipsis(
  head: RefObject<HTMLElement | null>,
  tail: RefObject<HTMLElement | null>,
  text: string,
) {
  // biome-ignore lint/correctness/useExhaustiveDependencies: a new text re-measures the same elements.
  useLayoutEffect(() => {
    const h = head.current;
    const t = tail.current;
    if (!h || !t || typeof ResizeObserver === "undefined") return;
    // Observing reports the first size at once, so a new text is measured even when the box keeps its width.
    const observer = new ResizeObserver(() => snug(h, t));
    observer.observe(h);
    // A web font arriving changes the glyphs' widths but not the box's.
    let live = true;
    void document.fonts?.ready.then(() => {
      if (live) snug(h, t);
    });
    return () => {
      live = false;
      observer.disconnect();
    };
  }, [head, tail, text]);
}
