import type { ViewportInput } from "@open-factory/shared";

/**
 * The driver's mouse and keys as CDP input (spec §7.3): `Input.dispatchMouseEvent` and `Input.dispatchKeyEvent`, with
 * an explicit modifiers bitmask on every event, `windowsVirtualKeyCode` from `code` (else `key`), `text` for printable
 * keys, and the mouse `buttons` kept consistent across press, move and release. Coordinates arrive in frame pixels and
 * go out in CSS pixels. Nothing here logs: typed text is never logged.
 */

/** CDP's modifier bits, which the wire's `modifiers` already uses. */
export const MODIFIERS = { alt: 1, ctrl: 2, meta: 4, shift: 8 } as const;

type MouseInput = Extract<ViewportInput, { type: "mouse" }>;
type KeyInput = Extract<ViewportInput, { type: "key" }>;
export type Rect = { x: number; y: number; width: number; height: number };

/**
 * What a frame's pixels are, for its scale (CSS px per frame px): a screencast frame is the page viewport in DIP at
 * `pageScaleFactor` (pinch zoom); a polled frame is its JPEG's pixels for a viewport `cssWidth` CSS px wide.
 */
export type FrameMeta =
  | { kind: "screencast"; pageScaleFactor?: number }
  | { kind: "polled"; imageWidth: number; cssWidth?: number };

const positive = (n: number | undefined): n is number =>
  typeof n === "number" && Number.isFinite(n) && n > 0;

/** CSS px per frame px; 1 when the metadata says nothing usable. */
export function frameScale(m: FrameMeta): number {
  if (m.kind === "screencast") return positive(m.pageScaleFactor) ? 1 / m.pageScaleFactor : 1;
  return positive(m.cssWidth) && positive(m.imageWidth) ? m.cssWidth / m.imageWidth : 1;
}

export const toCss = (scale: number, x: number, y: number) => ({ x: x * scale, y: y * scale });

/** A box in CSS px (a page read's) as frame px, for the wire. */
export const rectToFrame = (scale: number, r: Rect): Rect => ({
  x: r.x / scale,
  y: r.y / scale,
  width: r.width / scale,
  height: r.height / scale,
});

const BUTTON_BIT = { left: 1, right: 2, middle: 4 } as const;
const MOUSE_TYPE = {
  press: "mousePressed",
  release: "mouseReleased",
  move: "mouseMoved",
  wheel: "mouseWheel",
} as const;

export type MouseEventParams = {
  type: (typeof MOUSE_TYPE)[keyof typeof MOUSE_TYPE];
  x: number;
  y: number;
  button: "left" | "middle" | "right" | "none";
  buttons: number;
  clickCount?: number;
  deltaX?: number;
  deltaY?: number;
  modifiers: number;
};

/** One driver's mouse: which buttons are down, so every event carries the same `buttons`. */
export class InputMapper {
  private buttons = 0;
  /** Where the mouse last was, in CSS px: a `release` lets go there. */
  private at = { x: 0, y: 0 };

  mouse(m: MouseInput, scale: number): MouseEventParams {
    const { x, y } = toCss(scale, m.x, m.y);
    this.at = { x, y };
    const modifiers = m.modifiers ?? 0;
    if (m.event === "press" || m.event === "release") {
      const button = m.button ?? "left";
      if (m.event === "press") this.buttons |= BUTTON_BIT[button];
      else this.buttons &= ~BUTTON_BIT[button];
      return {
        type: MOUSE_TYPE[m.event],
        x,
        y,
        button,
        buttons: this.buttons,
        clickCount: m.clicks ?? 1,
        modifiers,
      };
    }
    if (m.event === "wheel")
      return {
        type: "mouseWheel",
        x,
        y,
        button: "none",
        buttons: this.buttons,
        deltaX: m.deltaX ?? 0,
        deltaY: m.deltaY ?? 0,
        modifiers,
      };
    return { type: "mouseMoved", x, y, button: this.held(), buttons: this.buttons, modifiers };
  }

  /** A new browser: nothing is held (the old one is gone, so nothing is let go). */
  reset(): void {
    this.buttons = 0;
  }

  /**
   * A drive ended or the driver changed: one `mouseReleased` per button still down, where the mouse last was, so the
   * page sees no drag that never ends; then nothing is held.
   */
  release(): MouseEventParams[] {
    const out: MouseEventParams[] = [];
    for (const button of ["left", "right", "middle"] as const) {
      if (!(this.buttons & BUTTON_BIT[button])) continue;
      this.buttons &= ~BUTTON_BIT[button];
      out.push({
        type: "mouseReleased",
        ...this.at,
        button,
        buttons: this.buttons,
        clickCount: 1,
        modifiers: 0,
      });
    }
    return out;
  }

  /** The button a move drags with: the first one down. */
  private held(): MouseEventParams["button"] {
    if (this.buttons & BUTTON_BIT.left) return "left";
    if (this.buttons & BUTTON_BIT.right) return "right";
    if (this.buttons & BUTTON_BIT.middle) return "middle";
    return "none";
  }
}

/** `KeyboardEvent.code` → Windows virtual key code, for the keys whose code doesn't say it by pattern. */
const CODE_VK: Record<string, number> = {
  Backspace: 8,
  Tab: 9,
  Enter: 13,
  NumpadEnter: 13,
  ShiftLeft: 16,
  ShiftRight: 16,
  ControlLeft: 17,
  ControlRight: 17,
  AltLeft: 18,
  AltRight: 18,
  Pause: 19,
  CapsLock: 20,
  Escape: 27,
  Space: 32,
  PageUp: 33,
  PageDown: 34,
  End: 35,
  Home: 36,
  ArrowLeft: 37,
  ArrowUp: 38,
  ArrowRight: 39,
  ArrowDown: 40,
  PrintScreen: 44,
  Insert: 45,
  Delete: 46,
  MetaLeft: 91,
  MetaRight: 92,
  ContextMenu: 93,
  NumpadMultiply: 106,
  NumpadAdd: 107,
  NumpadSubtract: 109,
  NumpadDecimal: 110,
  NumpadDivide: 111,
  NumLock: 144,
  ScrollLock: 145,
  Semicolon: 186,
  Equal: 187,
  Comma: 188,
  Minus: 189,
  Period: 190,
  Slash: 191,
  Backquote: 192,
  BracketLeft: 219,
  Backslash: 220,
  BracketRight: 221,
  Quote: 222,
  IntlBackslash: 226,
};

/** `KeyboardEvent.key` → the code it stands for, when the client sent no `code`. */
const KEY_CODE: Record<string, string> = {
  Backspace: "Backspace",
  Tab: "Tab",
  Enter: "Enter",
  Shift: "ShiftLeft",
  Control: "ControlLeft",
  Alt: "AltLeft",
  Meta: "MetaLeft",
  Pause: "Pause",
  CapsLock: "CapsLock",
  Escape: "Escape",
  " ": "Space",
  PageUp: "PageUp",
  PageDown: "PageDown",
  End: "End",
  Home: "Home",
  ArrowLeft: "ArrowLeft",
  ArrowUp: "ArrowUp",
  ArrowRight: "ArrowRight",
  ArrowDown: "ArrowDown",
  Insert: "Insert",
  Delete: "Delete",
  ContextMenu: "ContextMenu",
  NumLock: "NumLock",
  ScrollLock: "ScrollLock",
};

function codeVk(code: string): number | undefined {
  const known = CODE_VK[code];
  if (known !== undefined) return known;
  let m = /^Key([A-Z])$/.exec(code);
  if (m?.[1]) return m[1].charCodeAt(0);
  m = /^Digit([0-9])$/.exec(code);
  if (m?.[1]) return m[1].charCodeAt(0);
  m = /^Numpad([0-9])$/.exec(code);
  if (m?.[1]) return 96 + Number(m[1]);
  m = /^F([1-9]|1[0-9]|2[0-4])$/.exec(code);
  if (m?.[1]) return 111 + Number(m[1]);
  return undefined;
}

/** The Windows virtual key code for a key: from `code`, else from `key`; undefined for one it can't tell (Dead). */
export function virtualKeyCode(code: string | undefined, key: string): number | undefined {
  if (code) {
    const vk = codeVk(code);
    if (vk !== undefined) return vk;
  }
  const named = KEY_CODE[key] ?? (/^F([1-9]|1[0-9]|2[0-4])$/.test(key) ? key : undefined);
  if (named) return codeVk(named);
  if (/^[a-zA-Z]$/.test(key)) return key.toUpperCase().charCodeAt(0);
  if (/^[0-9]$/.test(key)) return key.charCodeAt(0);
  return undefined;
}

/** DOM key location: 1 left, 2 right, 3 numpad; undefined for the standard one. */
function location(code: string | undefined): number | undefined {
  if (!code) return undefined;
  if (code.startsWith("Numpad")) return 3;
  if (code.endsWith("Left") && !code.startsWith("Arrow")) return 1;
  if (code.endsWith("Right") && !code.startsWith("Arrow")) return 2;
  return undefined;
}

export type KeyEventParams = {
  type: "keyDown" | "rawKeyDown" | "keyUp";
  key: string;
  code?: string;
  text?: string;
  unmodifiedText?: string;
  windowsVirtualKeyCode?: number;
  nativeVirtualKeyCode?: number;
  location?: number;
  modifiers: number;
};

/**
 * One wire key event as `Input.dispatchKeyEvent` params. A down with text (a printable key, or Enter's "\r") is a
 * `keyDown` that types it; a Ctrl or ⌘ chord types nothing (Ctrl+A selects all), so it and every non-text key are a
 * `rawKeyDown`.
 */
export function keyEvents(k: KeyInput): KeyEventParams[] {
  const modifiers = k.modifiers ?? 0;
  const vk = virtualKeyCode(k.code, k.key);
  const loc = location(k.code);
  const base = {
    key: k.key,
    ...(k.code ? { code: k.code } : {}),
  };
  const codes = {
    ...(vk !== undefined ? { windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk } : {}),
    ...(loc !== undefined ? { location: loc } : {}),
    modifiers,
  };
  if (k.event === "up") return [{ type: "keyUp", ...base, ...codes }];
  const chord =
    (modifiers & (MODIFIERS.ctrl | MODIFIERS.meta)) !== 0 && (modifiers & MODIFIERS.alt) === 0;
  const text = chord ? undefined : (k.text ?? (k.key === "Enter" ? "\r" : undefined));
  if (!text) return [{ type: "rawKeyDown", ...base, ...codes }];
  return [{ type: "keyDown", ...base, text, unmodifiedText: text, ...codes }];
}
