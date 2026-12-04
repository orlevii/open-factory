import { describe, expect, test } from "vitest";
import {
  frameScale,
  InputMapper,
  keyEvents,
  MODIFIERS,
  rectToFrame,
  toCss,
  virtualKeyCode,
} from "./input.ts";

describe("keys", () => {
  test("a key with modifiers carries the bitmask on every Input.dispatchKeyEvent", () => {
    const mods = MODIFIERS.ctrl | MODIFIERS.shift;
    const all = [
      ...keyEvents({ type: "key", event: "down", key: "Shift", code: "ShiftLeft", modifiers: 8 }),
      ...keyEvents({
        type: "key",
        event: "down",
        key: "Control",
        code: "ControlLeft",
        modifiers: mods,
      }),
      ...keyEvents({
        type: "key",
        event: "down",
        key: "A",
        code: "KeyA",
        text: "A",
        modifiers: mods,
      }),
      ...keyEvents({ type: "key", event: "up", key: "A", code: "KeyA", modifiers: mods }),
      ...keyEvents({
        type: "key",
        event: "down",
        key: "ArrowLeft",
        code: "ArrowLeft",
        modifiers: mods,
      }),
    ];
    expect(all).toHaveLength(5);
    expect(all.map((e) => e.modifiers)).toEqual([8, mods, mods, mods, mods]);
    // No modifiers on the wire is an explicit 0, never absent.
    expect(
      keyEvents({ type: "key", event: "down", key: "b", code: "KeyB", text: "b" })[0],
    ).toMatchObject({
      modifiers: 0,
    });
  });

  test("a printable key sends its text; a command chord and a non-text key send none, with the virtual key code", () => {
    expect(keyEvents({ type: "key", event: "down", key: "a", code: "KeyA", text: "a" })).toEqual([
      {
        type: "keyDown",
        key: "a",
        code: "KeyA",
        text: "a",
        unmodifiedText: "a",
        windowsVirtualKeyCode: 65,
        nativeVirtualKeyCode: 65,
        modifiers: 0,
      },
    ]);
    // Ctrl+A selects all: no character is typed.
    expect(
      keyEvents({ type: "key", event: "down", key: "a", code: "KeyA", text: "a", modifiers: 2 })[0],
    ).toMatchObject({ type: "rawKeyDown", windowsVirtualKeyCode: 65 });
    expect(
      keyEvents({ type: "key", event: "down", key: "a", code: "KeyA", text: "a", modifiers: 2 })[0],
    ).not.toHaveProperty("text");
    expect(
      keyEvents({ type: "key", event: "down", key: "Backspace", code: "Backspace" })[0],
    ).toEqual({
      type: "rawKeyDown",
      key: "Backspace",
      code: "Backspace",
      windowsVirtualKeyCode: 8,
      nativeVirtualKeyCode: 8,
      modifiers: 0,
    });
    // Enter types "\r", so a form submits (keypress), as a real keyboard does.
    expect(keyEvents({ type: "key", event: "down", key: "Enter", code: "Enter" })[0]).toMatchObject(
      {
        type: "keyDown",
        text: "\r",
        windowsVirtualKeyCode: 13,
      },
    );
    expect(keyEvents({ type: "key", event: "up", key: "Enter", code: "Enter" })[0]).toEqual({
      type: "keyUp",
      key: "Enter",
      code: "Enter",
      windowsVirtualKeyCode: 13,
      nativeVirtualKeyCode: 13,
      modifiers: 0,
    });
    // Numpad and right-hand keys carry their location.
    expect(
      keyEvents({ type: "key", event: "down", key: "1", code: "Numpad1", text: "1" })[0],
    ).toMatchObject({
      windowsVirtualKeyCode: 97,
      location: 3,
    });
    expect(
      keyEvents({ type: "key", event: "down", key: "Shift", code: "ShiftRight", modifiers: 8 })[0],
    ).toMatchObject({ windowsVirtualKeyCode: 16, location: 2 });
  });

  test("the virtual key code comes from code, else from key", () => {
    expect(virtualKeyCode("KeyZ", "z")).toBe(90);
    expect(virtualKeyCode("Digit7", "7")).toBe(55);
    expect(virtualKeyCode("F6", "F6")).toBe(117);
    expect(virtualKeyCode("Tab", "Tab")).toBe(9);
    expect(virtualKeyCode(undefined, "Escape")).toBe(27);
    expect(virtualKeyCode(undefined, "q")).toBe(81);
    expect(virtualKeyCode("", "PageDown")).toBe(34);
    expect(virtualKeyCode(undefined, "Dead")).toBeUndefined();
  });
});

describe("mouse", () => {
  test("mouse x/y in frame px map to CSS px through the frame metadata", () => {
    // A screencast frame at page scale 2 (pinch zoom): a frame pixel is half a CSS pixel.
    const zoomed = frameScale({ kind: "screencast", pageScaleFactor: 2 });
    expect(zoomed).toBe(0.5);
    const m = new InputMapper();
    expect(
      m.mouse({ type: "mouse", event: "move", x: 200, y: 100, modifiers: 0 }, zoomed),
    ).toMatchObject({ type: "mouseMoved", x: 100, y: 50 });
    // A polled frame whose JPEG is 2560 wide for a 1280 CSS-pixel viewport (device pixel ratio 2).
    const polled = frameScale({ kind: "polled", imageWidth: 2560, cssWidth: 1280 });
    expect(polled).toBe(0.5);
    expect(toCss(polled, 640, 400)).toEqual({ x: 320, y: 200 });
    // Unknown metadata: frame px are CSS px.
    expect(frameScale({ kind: "screencast" })).toBe(1);
    expect(frameScale({ kind: "polled", imageWidth: 1280 })).toBe(1);
    // A focus box goes back the other way, CSS px → frame px.
    expect(rectToFrame(0.5, { x: 10, y: 20, width: 30, height: 40 })).toEqual({
      x: 20,
      y: 40,
      width: 60,
      height: 80,
    });
  });

  test("buttons stay consistent across press, move and release, with modifiers on every event", () => {
    const m = new InputMapper();
    const press = m.mouse(
      { type: "mouse", event: "press", x: 1, y: 2, button: "left", clicks: 1, modifiers: 8 },
      1,
    );
    expect(press).toEqual({
      type: "mousePressed",
      x: 1,
      y: 2,
      button: "left",
      buttons: 1,
      clickCount: 1,
      modifiers: 8,
    });
    expect(m.mouse({ type: "mouse", event: "move", x: 5, y: 6 }, 1)).toEqual({
      type: "mouseMoved",
      x: 5,
      y: 6,
      button: "left",
      buttons: 1,
      modifiers: 0,
    });
    expect(
      m.mouse({ type: "mouse", event: "release", x: 5, y: 6, button: "left", clicks: 1 }, 1),
    ).toEqual({
      type: "mouseReleased",
      x: 5,
      y: 6,
      button: "left",
      buttons: 0,
      clickCount: 1,
      modifiers: 0,
    });
    expect(m.mouse({ type: "mouse", event: "move", x: 7, y: 8 }, 1)).toMatchObject({
      button: "none",
      buttons: 0,
    });
    expect(
      m.mouse({ type: "mouse", event: "wheel", x: 7, y: 8, deltaY: 120, modifiers: 2 }, 1),
    ).toEqual({
      type: "mouseWheel",
      x: 7,
      y: 8,
      button: "none",
      buttons: 0,
      deltaX: 0,
      deltaY: 120,
      modifiers: 2,
    });
    // Two buttons down at once; a reset (a new driver or browser) lets go of both.
    m.mouse({ type: "mouse", event: "press", x: 0, y: 0, button: "right" }, 1);
    expect(m.mouse({ type: "mouse", event: "press", x: 0, y: 0, button: "left" }, 1)).toMatchObject(
      {
        buttons: 3,
      },
    );
    m.reset();
    expect(m.mouse({ type: "mouse", event: "move", x: 0, y: 0 }, 1)).toMatchObject({ buttons: 0 });
  });

  test("release lets go of every held button where the mouse last was, and then nothing is held", () => {
    const m = new InputMapper();
    expect(m.release()).toEqual([]);
    m.mouse({ type: "mouse", event: "press", x: 10, y: 20, button: "left" }, 0.5);
    m.mouse({ type: "mouse", event: "press", x: 10, y: 20, button: "right" }, 0.5);
    m.mouse({ type: "mouse", event: "move", x: 40, y: 60 }, 0.5);
    expect(m.release()).toEqual([
      {
        type: "mouseReleased",
        x: 20,
        y: 30,
        button: "left",
        buttons: 2,
        clickCount: 1,
        modifiers: 0,
      },
      {
        type: "mouseReleased",
        x: 20,
        y: 30,
        button: "right",
        buttons: 0,
        clickCount: 1,
        modifiers: 0,
      },
    ]);
    expect(m.release()).toEqual([]);
    expect(m.mouse({ type: "mouse", event: "move", x: 0, y: 0 }, 1)).toMatchObject({
      button: "none",
      buttons: 0,
    });
  });
});
