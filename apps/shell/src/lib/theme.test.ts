import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import boot from "../../public/theme-boot.js?raw";
import {
  applyTheme,
  readThemePreference,
  resolveTheme,
  setThemePreference,
  THEME_KEY,
  type ThemePreference,
  useSystemThemeSync,
  useThemePreference,
} from "./theme.ts";

/** `prefers-color-scheme: dark` answers `dark`; `flip` changes it and tells the listeners. */
function systemDark(dark: boolean) {
  let now = dark;
  const listeners = new Set<() => void>();
  vi.spyOn(window, "matchMedia").mockImplementation(
    (query: string) =>
      ({
        get matches() {
          return query === "(prefers-color-scheme: dark)" && now;
        },
        media: query,
        addEventListener: (_: string, fn: () => void) => listeners.add(fn),
        removeEventListener: (_: string, fn: () => void) => listeners.delete(fn),
      }) as unknown as MediaQueryList,
  );
  return {
    flip(to: boolean) {
      now = to;
      for (const fn of listeners) fn();
    },
    listeners,
  };
}

const html = document.documentElement;
const meta = () => document.querySelector('meta[name="theme-color"]')?.getAttribute("content");
const snapshot = () => ({
  theme: html.dataset.theme,
  scheme: html.style.colorScheme,
  meta: meta(),
});

beforeEach(() => {
  localStorage.clear();
  const m = document.createElement("meta");
  m.name = "theme-color";
  m.content = "#FBF6F0";
  document.head.append(m);
  delete html.dataset.theme;
  html.style.colorScheme = "";
});
afterEach(() => {
  vi.restoreAllMocks();
  document.head.querySelector('meta[name="theme-color"]')?.remove();
  localStorage.clear();
});

describe("resolveTheme", () => {
  test("light and dark are themselves; system follows the system", () => {
    expect(resolveTheme("light", true)).toBe("light");
    expect(resolveTheme("dark", false)).toBe("dark");
    expect(resolveTheme("system", true)).toBe("dark");
    expect(resolveTheme("system", false)).toBe("light");
  });
});

describe("the stored preference", () => {
  test("it is read from bwn-shell-theme; anything else is system", () => {
    expect(THEME_KEY).toBe("bwn-shell-theme");
    expect(readThemePreference()).toBe("system");
    localStorage.setItem(THEME_KEY, "dark");
    expect(readThemePreference()).toBe("dark");
    localStorage.setItem(THEME_KEY, "purple");
    expect(readThemePreference()).toBe("system");
  });

  test("storage that throws reads as system", () => {
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new DOMException("denied", "SecurityError");
    });
    expect(readThemePreference()).toBe("system");
  });

  test("choosing one stores it and applies it to the document", () => {
    systemDark(false);
    setThemePreference("dark");
    expect(localStorage.getItem(THEME_KEY)).toBe("dark");
    expect(snapshot()).toEqual({ theme: "dark", scheme: "dark", meta: "#15171A" });
    setThemePreference("system");
    expect(localStorage.getItem(THEME_KEY)).toBe("system");
    expect(snapshot()).toEqual({ theme: "light", scheme: "light", meta: "#FBF6F0" });
  });

  test("storage that refuses the write still applies the choice, and keeps it for this session", () => {
    systemDark(false);
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new DOMException("full", "QuotaExceededError");
    });
    expect(() => setThemePreference("dark")).not.toThrow();
    expect(html.dataset.theme).toBe("dark");
    expect(readThemePreference()).toBe("dark");
    vi.restoreAllMocks();
    systemDark(false);
    setThemePreference("light");
    expect(readThemePreference()).toBe("light");
  });
});

describe("theme-boot.js agrees with theme.ts", () => {
  const stored: (string | null)[] = [null, "system", "light", "dark", "purple"];
  for (const value of stored)
    for (const dark of [false, true])
      test(`stored ${value ?? "nothing"}, system ${dark ? "dark" : "light"}`, () => {
        systemDark(dark);
        if (value !== null) localStorage.setItem(THEME_KEY, value);
        new Function(boot)();
        const fromBoot = snapshot();
        delete html.dataset.theme;
        html.style.colorScheme = "";
        applyTheme(resolveTheme(readThemePreference(), dark));
        expect(snapshot()).toEqual(fromBoot);
      });
});

describe("useThemePreference", () => {
  test("every user of it sees a choice made through any of them", () => {
    systemDark(false);
    const a = renderHook(() => useThemePreference());
    const b = renderHook(() => useThemePreference());
    expect(a.result.current[0]).toBe("system");
    act(() => a.result.current[1]("dark"));
    expect(b.result.current[0]).toBe("dark");
    act(() => b.result.current[1]("system" as ThemePreference));
    expect(a.result.current[0]).toBe("system");
  });
});

describe("useSystemThemeSync", () => {
  test("on System, a change of the system's theme is applied at once", () => {
    const system = systemDark(false);
    setThemePreference("system");
    const { unmount } = renderHook(() => useSystemThemeSync());
    act(() => system.flip(true));
    expect(html.dataset.theme).toBe("dark");
    act(() => system.flip(false));
    expect(html.dataset.theme).toBe("light");
    unmount();
    expect(system.listeners.size).toBe(0);
  });

  test("on a fixed choice, the system's theme changes nothing", () => {
    const system = systemDark(false);
    setThemePreference("light");
    renderHook(() => useSystemThemeSync());
    act(() => system.flip(true));
    expect(html.dataset.theme).toBe("light");
  });
});
