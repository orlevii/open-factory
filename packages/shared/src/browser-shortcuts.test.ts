import { describe, expect, test } from "vitest";
import { DROPPED_SHORTCUTS, droppedShortcut } from "./browser-shortcuts.ts";

const ALT = 1;
const CTRL = 2;
const META = 4;
const SHIFT = 8;

describe("droppedShortcut", () => {
  test.each([
    ["Ctrl+T", "t", "KeyT", CTRL],
    ["Ctrl+W", "w", "KeyW", CTRL],
    ["Ctrl+N", "n", "KeyN", CTRL],
    ["Ctrl+F4", "F4", "F4", CTRL],
    ["Ctrl+Shift+T", "T", "KeyT", CTRL | SHIFT],
    ["Ctrl+Shift+N", "N", "KeyN", CTRL | SHIFT],
    ["Ctrl+Shift+W", "W", "KeyW", CTRL | SHIFT],
    ["Ctrl+Shift+Q", "Q", "KeyQ", CTRL | SHIFT],
    ["Alt+F4", "F4", "F4", ALT],
    ["Ctrl+Tab", "Tab", "Tab", CTRL],
    ["Ctrl+Shift+Tab", "Tab", "Tab", CTRL | SHIFT],
    ["Ctrl+PageUp", "PageUp", "PageUp", CTRL],
    ["Ctrl+PageDown", "PageDown", "PageDown", CTRL],
    ["Ctrl+1", "1", "Digit1", CTRL],
    ["Ctrl+9", "9", "Digit9", CTRL],
    ["Ctrl+O", "o", "KeyO", CTRL],
    ["Ctrl+S", "s", "KeyS", CTRL],
    ["Ctrl+P", "p", "KeyP", CTRL],
    ["Ctrl+H", "h", "KeyH", CTRL],
    ["Ctrl+J", "j", "KeyJ", CTRL],
    ["Ctrl+L", "l", "KeyL", CTRL],
    ["Ctrl+D", "d", "KeyD", CTRL],
    ["Ctrl+U", "u", "KeyU", CTRL],
    ["F6", "F6", "F6", 0],
    ["F11", "F11", "F11", 0],
    ["F12", "F12", "F12", 0],
    ["Ctrl+Shift+I", "I", "KeyI", CTRL | SHIFT],
  ])("drops %s", (label, key, code, modifiers) => {
    expect(droppedShortcut({ key, code, modifiers })?.label).toBe(label);
    // ⌘ added changes nothing; without a code the key says it.
    expect(droppedShortcut({ key, code, modifiers: modifiers | META })?.label).toBe(label);
    expect(droppedShortcut({ key, modifiers })?.label).toBe(label);
  });

  test.each([
    ["a", "KeyA", CTRL],
    ["c", "KeyC", CTRL],
    ["v", "KeyV", CTRL],
    ["x", "KeyX", CTRL],
    ["z", "KeyZ", CTRL],
    ["y", "KeyY", CTRL],
    ["Z", "KeyZ", CTRL | SHIFT],
    ["a", "KeyA", META],
    ["v", "KeyV", META],
    ["t", "KeyT", META],
    ["w", "KeyW", META],
    ["Backspace", "Backspace", CTRL],
    ["ArrowLeft", "ArrowLeft", CTRL],
    ["ArrowRight", "ArrowRight", CTRL | SHIFT],
    ["Tab", "Tab", 0],
    ["Tab", "Tab", SHIFT],
    ["t", "KeyT", 0],
    ["T", "KeyT", SHIFT],
    ["F5", "F5", 0],
    ["r", "KeyR", CTRL],
    ["Escape", "Escape", 0],
    ["Enter", "Enter", 0],
    ["1", "Digit1", 0],
    ["Control", "ControlLeft", CTRL],
  ])("passes %s (%s, modifiers %i)", (key, code, modifiers) => {
    expect(droppedShortcut({ key, code, modifiers })).toBeUndefined();
  });

  test("the physical key decides: an AZERTY Ctrl+A (KeyQ) passes, the layout's Ctrl+W on KeyZ passes", () => {
    expect(droppedShortcut({ key: "a", code: "KeyQ", modifiers: CTRL })).toBeUndefined();
    expect(droppedShortcut({ key: "w", code: "KeyZ", modifiers: CTRL })).toBeUndefined();
  });

  test("every entry is a distinct chord with a label", () => {
    const chords = DROPPED_SHORTCUTS.map((s) => `${s.modifiers}:${s.code}`);
    expect(new Set(chords).size).toBe(chords.length);
    for (const s of DROPPED_SHORTCUTS) expect(s.label).toMatch(/\S/);
  });
});
