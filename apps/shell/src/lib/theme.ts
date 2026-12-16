/**
 * The shell's theme (design §2.5): System, Light or Dark, kept in localStorage["bwn-shell-theme"] (the one
 * localStorage use in the shell, and not a secret, spec §8.2) and applied to `<html data-theme>`, which every frame's
 * shell-state follows (frames/use-shell-environment.ts observes it). public/theme-boot.js does the same before first
 * paint; theme.test.ts checks the two agree.
 */
import { useCallback, useEffect, useSyncExternalStore } from "react";

export type ThemePreference = "system" | "light" | "dark";
export type Theme = "light" | "dark";

export const THEME_KEY = "bwn-shell-theme";
const SYSTEM_DARK = "(prefers-color-scheme: dark)";
/** The page ground of each theme, for the browser's chrome (`<meta name="theme-color">`). */
const THEME_COLOR: Record<Theme, string> = { light: "#FBF6F0", dark: "#15171A" };

const parse = (v: unknown): ThemePreference =>
  v === "light" || v === "dark" || v === "system" ? v : "system";

/** The choice storage refused to keep (blocked or full): it holds for this session. */
let unsaved: ThemePreference | null = null;
const listeners = new Set<() => void>();

export function readThemePreference(): ThemePreference {
  if (unsaved !== null) return unsaved;
  try {
    return parse(localStorage.getItem(THEME_KEY));
  } catch {
    return "system";
  }
}

export function resolveTheme(pref: ThemePreference, systemDark: boolean): Theme {
  return pref === "system" ? (systemDark ? "dark" : "light") : pref;
}

function systemIsDark(): boolean {
  return typeof window.matchMedia === "function" && window.matchMedia(SYSTEM_DARK).matches;
}

export function applyTheme(theme: Theme): void {
  const root = document.documentElement;
  root.dataset.theme = theme;
  root.style.colorScheme = theme;
  document.querySelector('meta[name="theme-color"]')?.setAttribute("content", THEME_COLOR[theme]);
}

/** Stores the choice (in memory when storage refuses it) and applies it at once. */
export function setThemePreference(pref: ThemePreference): void {
  try {
    localStorage.setItem(THEME_KEY, pref);
    unsaved = null;
  } catch {
    unsaved = pref;
  }
  applyTheme(resolveTheme(pref, systemIsDark()));
  for (const fn of listeners) fn();
}

function subscribe(fn: () => void) {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}

/** The current choice and its setter; every user sees a choice made through any of them. */
export function useThemePreference(): [ThemePreference, (pref: ThemePreference) => void] {
  const pref = useSyncExternalStore(subscribe, readThemePreference);
  return [pref, useCallback((p: ThemePreference) => setThemePreference(p), [])];
}

/** On System, follows a change of the system's theme while the app is open. Mounted once (the layout). */
export function useSystemThemeSync(): void {
  useEffect(() => {
    if (typeof window.matchMedia !== "function") return;
    const media = window.matchMedia(SYSTEM_DARK);
    const onChange = () => {
      if (readThemePreference() === "system") applyTheme(resolveTheme("system", media.matches));
    };
    media.addEventListener("change", onChange);
    return () => media.removeEventListener("change", onChange);
  }, []);
}
