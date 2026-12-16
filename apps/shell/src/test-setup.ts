import "@testing-library/jest-dom/vitest";
import "fake-indexeddb/auto";
import { cleanup } from "@testing-library/react";
import { afterEach } from "vitest";

afterEach(() => {
  cleanup();
});

// jsdom has no matchMedia: the menus and dialogs ask whether the viewport is a phone. A desktop answers false;
// a test that needs a phone calls `setPhone(true)` from test-shell.tsx (the afterEach below puts the desktop back),
// and one that needs the installed app calls `setInstalled(true)` before the shell renders.
// The flag lives on window, so the setup file and the test files share it however their modules are loaded.
type Flags = { __phone?: boolean; __installed?: boolean };
const flags = () => window as unknown as Flags;
const phoneFlag = () => flags().__phone === true;
afterEach(() => {
  flags().__phone = false;
  flags().__installed = false;
});

if (typeof window.matchMedia !== "function") {
  window.matchMedia = ((query: string) => ({
    // Only the shell's phone query (width < 48rem) follows `phone`, and `display-mode: standalone` follows
    // `installed` (`setInstalled`); anything else is false.
    get matches() {
      if (query === "(display-mode: standalone)") return flags().__installed === true;
      return phoneFlag() && query.includes("48rem");
    },
    media: query,
    onchange: null,
    addEventListener: () => {},
    removeEventListener: () => {},
    addListener: () => {},
    removeListener: () => {},
    dispatchEvent: () => false,
  })) as typeof window.matchMedia;
}

// jsdom has no ResizeObserver, which Radix's popper and Sonner use.
if (typeof window.ResizeObserver !== "function") {
  window.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
}

// jsdom has no pointer capture, which Vaul's drag handling calls on press.
for (const name of ["setPointerCapture", "releasePointerCapture"] as const) {
  if (typeof Element.prototype[name] !== "function") Element.prototype[name] = () => {};
}
if (typeof Element.prototype.hasPointerCapture !== "function")
  Element.prototype.hasPointerCapture = () => false;
