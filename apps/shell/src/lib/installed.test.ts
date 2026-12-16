import { afterEach, describe, expect, test, vi } from "vitest";
import { isInstalled, onInstalledChange } from "./installed.ts";

/** A matchMedia whose `display-mode` is `mode`, with change listeners a test can fire. */
function displayMode(mode: string | null) {
  const listeners = new Map<string, Set<() => void>>();
  vi.spyOn(window, "matchMedia").mockImplementation(
    (query: string) =>
      ({
        matches: mode !== null && query === `(display-mode: ${mode})`,
        media: query,
        addEventListener: (_: string, fn: () => void) => {
          const set = listeners.get(query) ?? new Set();
          set.add(fn);
          listeners.set(query, set);
        },
        removeEventListener: (_: string, fn: () => void) => listeners.get(query)?.delete(fn),
      }) as unknown as MediaQueryList,
  );
  return {
    fire: (query: string) => {
      for (const fn of listeners.get(query) ?? []) fn();
    },
    count: () => [...listeners.values()].reduce((n, s) => n + s.size, 0),
  };
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("isInstalled", () => {
  test("standalone is the installed app", () => {
    displayMode("standalone");
    expect(isInstalled()).toBe(true);
  });

  test("window-controls-overlay is the installed app too", () => {
    displayMode("window-controls-overlay");
    expect(isInstalled()).toBe(true);
  });

  test("a browser tab is not", () => {
    displayMode("browser");
    expect(isInstalled()).toBe(false);
    displayMode(null);
    expect(isInstalled()).toBe(false);
  });

  test("no matchMedia at all is not", () => {
    vi.stubGlobal("matchMedia", undefined);
    expect(isInstalled()).toBe(false);
    vi.unstubAllGlobals();
  });
});

describe("onInstalledChange", () => {
  test("hears either display mode change, and stops when unsubscribed", () => {
    const mm = displayMode("browser");
    const fn = vi.fn();
    const off = onInstalledChange(fn);
    mm.fire("(display-mode: standalone)");
    mm.fire("(display-mode: window-controls-overlay)");
    expect(fn).toHaveBeenCalledTimes(2);
    off();
    expect(mm.count()).toBe(0);
  });
});
