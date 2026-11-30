import { vi } from "vitest";

/** Installs a ResizeObserver that reports `px` as the observed element's content-box width (what useDrill measures) as soon as it observes (jsdom has none). */
export function stubPageWidth(px: number) {
  vi.stubGlobal(
    "ResizeObserver",
    class {
      constructor(private cb: ResizeObserverCallback) {}
      observe(target: Element) {
        this.cb([{ target, contentRect: { width: px } } as ResizeObserverEntry], this as never);
      }
      unobserve() {}
      disconnect() {}
    },
  );
}
