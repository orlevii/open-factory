/**
 * Browser spec §8.4 (design N7): the driver's key chords that act on Chromium's own UI instead of the page (a tab or
 * window opened, closed or switched, a native dialog or a browser page opened, the window's chrome changed). The
 * server drops them in the key path, and the client (the frame's key handler, `desktop-input.tsx`) drops them too,
 * key down and up, before they are sent. The list is the
 * real-browser check's (`browser.int.test.ts`), plus the members of the same accelerator families it doesn't send.
 *
 * Matched on the physical key (`KeyboardEvent.code`, else derived from `key`) and the exact Ctrl, Alt and Shift state;
 * ⌘ (Meta) is ignored: on Linux Chromium ⌘ is no accelerator (measured), and a chord with it added is still dropped.
 * Editing chords (Ctrl+A, C, V, X, Z, Y, Ctrl+Backspace, Ctrl+Arrow) and plain keys (Tab included) always pass.
 */

/** CDP's modifier bits (the wire's `modifiers`). */
const ALT = 1;
const CTRL = 2;
const META = 4;
const SHIFT = 8;

export type DroppedShortcut = {
  /** As a person reads it, e.g. "Ctrl+Shift+T". */
  label: string;
  /** Ctrl, Alt and Shift as CDP bits; ⌘ never counts. */
  modifiers: number;
  /** `KeyboardEvent.code`. */
  code: string;
};

const chord = (mods: string, code: string, name = code.replace(/^(Key|Digit)/, "")) => {
  let modifiers = 0;
  for (const m of mods.split("+").filter(Boolean))
    modifiers |= { Ctrl: CTRL, Alt: ALT, Shift: SHIFT }[m] ?? 0;
  return { label: mods ? `${mods}+${name}` : name, modifiers, code };
};

const digits = (mods: string) =>
  [1, 2, 3, 4, 5, 6, 7, 8, 9].flatMap((n) => [
    chord(mods, `Digit${n}`),
    chord(mods, `Numpad${n}`, `Numpad${n}`),
  ]);

export const DROPPED_SHORTCUTS: readonly DroppedShortcut[] = [
  // Tabs and windows: new, close, reopen, switch, quit.
  chord("Ctrl", "KeyT"),
  chord("Ctrl", "KeyW"),
  chord("Ctrl", "KeyN"),
  chord("Ctrl", "F4"),
  chord("Ctrl+Shift", "KeyT"),
  chord("Ctrl+Shift", "KeyN"),
  chord("Ctrl+Shift", "KeyW"),
  chord("Ctrl+Shift", "KeyQ"),
  chord("Alt", "F4"),
  chord("Ctrl", "Tab"),
  chord("Ctrl+Shift", "Tab"),
  chord("Ctrl", "PageUp"),
  chord("Ctrl", "PageDown"),
  chord("Ctrl+Shift", "PageUp"),
  chord("Ctrl+Shift", "PageDown"),
  ...digits("Ctrl"),
  ...digits("Alt"),
  // Native dialogs and browser pages: open, save, print, history, downloads, the address bar, bookmark, view source,
  // the bookmark manager, clear data, the task manager, the app menu.
  chord("Ctrl", "KeyO"),
  chord("Ctrl", "KeyS"),
  chord("Ctrl", "KeyP"),
  chord("Ctrl", "KeyH"),
  chord("Ctrl", "KeyJ"),
  chord("Ctrl", "KeyL"),
  chord("Ctrl", "KeyD"),
  chord("Ctrl", "KeyU"),
  chord("Ctrl+Shift", "KeyO"),
  chord("Ctrl+Shift", "KeyB"),
  chord("Ctrl+Shift", "Delete"),
  chord("Shift", "Escape"),
  chord("Alt", "KeyF"),
  chord("", "F10"),
  // The window's chrome: the toolbar's focus, full screen, DevTools.
  chord("", "F6"),
  chord("", "F11"),
  chord("", "F12"),
  chord("Ctrl+Shift", "KeyI"),
  chord("Ctrl+Shift", "KeyJ"),
  chord("Ctrl+Shift", "KeyC"),
];

/** `KeyboardEvent.key` → the code it stands for, when a key event came without one. */
function codeOf(key: string): string | undefined {
  if (/^[a-zA-Z]$/.test(key)) return `Key${key.toUpperCase()}`;
  if (/^[0-9]$/.test(key)) return `Digit${key}`;
  if (/^F([1-9]|1[0-9]|2[0-4])$/.test(key)) return key;
  if (["Tab", "PageUp", "PageDown", "Delete", "Escape"].includes(key)) return key;
  return undefined;
}

const BY_CHORD = new Map(DROPPED_SHORTCUTS.map((s) => [`${s.modifiers}:${s.code}`, s]));

/** The dropped shortcut a key event is, if any (both its down and its up are dropped). */
export function droppedShortcut(k: {
  key: string;
  code?: string | undefined;
  modifiers?: number | undefined;
}): DroppedShortcut | undefined {
  const code = k.code || codeOf(k.key);
  if (!code) return undefined;
  const mods = (k.modifiers ?? 0) & ~META & (ALT | CTRL | SHIFT);
  return BY_CHORD.get(`${mods}:${code}`);
}
