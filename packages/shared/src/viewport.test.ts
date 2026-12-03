import { describe, expect, test } from "vitest";
import { viewportClientMessageSchema as c, viewportServerMessageSchema as s } from "./viewport.ts";

describe("viewport client protocol", () => {
  test("an unknown client field is refused", () => {
    expect(c.safeParse({ type: "key", event: "down", key: "a", extra: 1 }).success).toBe(false);
  });
  test("key text over 8 chars is refused", () => {
    expect(c.safeParse({ type: "key", event: "down", key: "a", text: "123456789" }).success).toBe(
      false,
    );
    expect(c.safeParse({ type: "key", event: "down", key: "a", text: "12345678" }).success).toBe(
      true,
    );
  });
  test("key and code over 32 chars are refused", () => {
    expect(c.safeParse({ type: "key", event: "up", key: "k".repeat(33) }).success).toBe(false);
    expect(c.safeParse({ type: "key", event: "up", key: "a", code: "k".repeat(33) }).success).toBe(
      false,
    );
  });
  test("a hand_back note over 500 chars is refused", () => {
    expect(c.safeParse({ type: "hand_back", note: "n".repeat(501) }).success).toBe(false);
    expect(c.safeParse({ type: "hand_back", note: "n".repeat(500) }).success).toBe(true);
  });
  test("a take_over device over 60 chars is refused", () => {
    expect(c.safeParse({ type: "take_over", device: "d".repeat(61) }).success).toBe(false);
    expect(c.safeParse({ type: "take_over", device: "d".repeat(60) }).success).toBe(true);
  });
  test("maxFps is an int in 1..30", () => {
    for (const maxFps of [0, 31, 1.5])
      expect(c.safeParse({ type: "config", maxFps }).success).toBe(false);
    expect(c.safeParse({ type: "config", maxFps: 30 }).success).toBe(true);
  });
  test("mouse coordinates must be finite and modifiers 0..15", () => {
    const m = { type: "mouse", event: "move", x: 1, y: 2 };
    expect(c.safeParse(m).success).toBe(true);
    expect(c.safeParse({ ...m, x: Number.POSITIVE_INFINITY }).success).toBe(false);
    expect(c.safeParse({ ...m, modifiers: 16 }).success).toBe(false);
    expect(c.safeParse({ ...m, event: "drag" }).success).toBe(false);
  });
});

describe("viewport server protocol", () => {
  test("a frame and an error parse", () => {
    expect(s.safeParse({ type: "frame", seq: 1, jpeg: "AA", width: 1, height: 2 }).success).toBe(
      true,
    );
    expect(s.safeParse({ type: "error", code: "nope" }).success).toBe(false);
  });
});
