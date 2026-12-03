import { type RefObject, useEffect, useState } from "react";

/**
 * With the phone keyboard up (the hidden keyboard field has focus), the height the frame box may take: from its top
 * to the bottom of what the visual viewport still shows (spec §8.3), as a CSS length; `dvh` where the browser has no
 * `visualViewport`. Null while the keyboard is down, and on a desktop, where the field never takes focus: no layout
 * change then. It follows the visual viewport as the keyboard opens, resizes or the page scrolls under it.
 */
export function useKeyboardFit(
  boxRef: RefObject<HTMLElement | null>,
  keyboardRef: RefObject<HTMLInputElement | null>,
): string | null {
  const [fit, setFit] = useState<string | null>(null);
  useEffect(() => {
    const vv = window.visualViewport;
    let up = false;
    const measure = () => {
      const box = boxRef.current;
      if (!up || !box) return setFit(null);
      const top = Math.round(box.getBoundingClientRect().top);
      setFit(
        vv
          ? `${Math.max(0, Math.round(vv.offsetTop + vv.height) - top)}px`
          : `calc(100dvh - ${top}px)`,
      );
    };
    const onIn = (e: FocusEvent) => {
      up = e.target !== null && e.target === keyboardRef.current;
      measure();
    };
    const onOut = (e: FocusEvent) => {
      if (e.target !== keyboardRef.current) return;
      up = false;
      measure();
    };
    up = keyboardRef.current !== null && document.activeElement === keyboardRef.current;
    measure();
    document.addEventListener("focusin", onIn);
    document.addEventListener("focusout", onOut);
    vv?.addEventListener("resize", measure);
    vv?.addEventListener("scroll", measure);
    return () => {
      document.removeEventListener("focusin", onIn);
      document.removeEventListener("focusout", onOut);
      vv?.removeEventListener("resize", measure);
      vv?.removeEventListener("scroll", measure);
    };
  }, [boxRef, keyboardRef]);
  return fit;
}
