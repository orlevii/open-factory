import { act } from "@testing-library/react";
import { vi } from "vitest";

export const IPHONE_UA =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1";
export const ANDROID_UA =
  "Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36";

/** This window's user agent, for `platform()` (restored by `vi.restoreAllMocks()`). */
export const userAgent = (ua: string) =>
  vi.spyOn(navigator, "userAgent", "get").mockReturnValue(ua);

const rect = (top: number, height: number) => ({
  x: 0,
  y: top,
  top,
  left: 0,
  width: height > 0 ? 400 : 0,
  height,
  right: height > 0 ? 400 : 0,
  bottom: top + height,
});

/** Chrome's VirtualKeyboard API on Android: `geometry(h)` is the keyboard coming up `h` px tall at the
 *  bottom of a `screen`-px window (0: down). Remove it with `remove()`. */
export function fakeVirtualKeyboard(screen = 800) {
  const vk = Object.assign(new EventTarget(), {
    overlaysContent: false,
    boundingRect: rect(0, 0),
    show: vi.fn(),
    hide: vi.fn(),
  });
  Object.defineProperty(navigator, "virtualKeyboard", { configurable: true, value: vk });
  return {
    vk,
    geometry(height: number) {
      vk.boundingRect = height > 0 ? rect(screen - height, height) : rect(0, 0);
      act(() => {
        vk.dispatchEvent(new Event("geometrychange"));
      });
    },
    remove: () => Reflect.deleteProperty(navigator, "virtualKeyboard"),
  };
}

/** A phone's visual viewport: what the screen shows above the keyboard. Remove it with `remove()`. */
export function fakeVisualViewport(height: number) {
  const vv = Object.assign(new EventTarget(), { height, offsetTop: 0, scale: 1 });
  Object.defineProperty(window, "visualViewport", { configurable: true, value: vv });
  return {
    resize(h: number) {
      vv.height = h;
      act(() => {
        vv.dispatchEvent(new Event("resize"));
      });
    },
    remove: () =>
      Object.defineProperty(window, "visualViewport", { configurable: true, value: null }),
  };
}
