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

describe("viewport wire bounds", () => {
  const mouse = { type: "mouse", event: "move", x: 1, y: 2 };
  test("ack seq must be a non-negative integer", () => {
    expect(c.safeParse({ type: "ack", seq: -1 }).success).toBe(false);
    expect(c.safeParse({ type: "ack", seq: 1.5 }).success).toBe(false);
    expect(c.safeParse({ type: "ack", seq: 0 }).success).toBe(true);
  });
  test("mouse with an unknown field is refused", () => {
    expect(c.safeParse({ ...mouse, extra: 1 }).success).toBe(false);
  });
  test("mouse coordinates beyond 1e6 are refused", () => {
    for (const k of ["x", "y"]) {
      expect(c.safeParse({ ...mouse, [k]: 1e6 + 1 }).success).toBe(false);
      expect(c.safeParse({ ...mouse, [k]: -1e6 - 1 }).success).toBe(false);
      expect(c.safeParse({ ...mouse, [k]: 1e6 }).success).toBe(true);
    }
    for (const k of ["deltaX", "deltaY"]) {
      expect(c.safeParse({ ...mouse, event: "wheel", [k]: 1e6 + 1 }).success).toBe(false);
      expect(c.safeParse({ ...mouse, event: "wheel", [k]: -1e6 - 1 }).success).toBe(false);
    }
  });
});

describe("viewport server protocol", () => {
  test("frame width and height must be positive integers", () => {
    const f = { type: "frame", seq: 1, jpeg: "AA", width: 1, height: 2 };
    expect(s.safeParse(f).success).toBe(true);
    expect(s.safeParse({ ...f, width: 0 }).success).toBe(false);
    expect(s.safeParse({ ...f, height: 1.5 }).success).toBe(false);
  });
  test("handed_back accepts each valid reason and refuses an unknown one", () => {
    for (const reason of [
      "handed_back",
      "cancelled",
      "idle",
      "disconnected",
      "server_restart",
      "agent_ended",
    ])
      expect(s.safeParse({ type: "handed_back", by: "x", reason }).success).toBe(true);
    expect(s.safeParse({ type: "handed_back", by: "x", reason: "because" }).success).toBe(false);
  });
  test("refused background is a plain list and a command field is refused (strict)", () => {
    const item = { taskId: "t1", kind: "shell", description: "dev server" };
    const m = { type: "refused", code: "background_work" };
    expect(s.safeParse({ ...m, background: [item] }).success).toBe(true);
    expect(s.safeParse({ ...m, background: [{ ...item, command: "rm -rf /" }] }).success).toBe(
      false,
    );
    expect(s.safeParse({ ...m, background: { tasks: [item], crons: 0 } }).success).toBe(false);
  });
  test("control's stopping is an optional boolean", () => {
    const m = {
      type: "control",
      phase: "pausing",
      driver: { ref: "r", name: "Ada", since: "2026-12-03T00:00:00.000Z" },
      you: "viewer",
    };
    expect(s.safeParse(m).success).toBe(true);
    expect(s.safeParse({ ...m, stopping: true }).success).toBe(true);
    expect(s.safeParse({ ...m, stopping: false }).success).toBe(true);
    expect(s.safeParse({ ...m, stopping: "yes" }).success).toBe(false);
    expect(s.safeParse({ ...m, stopping: 1 }).success).toBe(false);
    expect(s.safeParse({ ...m, stopping: [{ taskId: "t1" }] }).success).toBe(false);
  });
  test("a page title over 512 chars or a URL over 2048 chars is refused", () => {
    const p = {
      type: "page",
      url: `https://a.test/${"u".repeat(2048 - 15)}`,
      title: "t".repeat(512),
    };
    expect(s.safeParse(p).success).toBe(true);
    expect(s.safeParse({ ...p, title: "t".repeat(513) }).success).toBe(false);
    expect(s.safeParse({ ...p, url: `${p.url}u` }).success).toBe(false);
  });
  test("source carries an optional reason from a closed list, and nothing else (strict)", () => {
    expect(s.safeParse({ type: "source", connected: true }).success).toBe(true);
    for (const reason of ["hibernated", "unreachable", "stopped"])
      expect(s.safeParse({ type: "source", connected: false, reason }).success).toBe(true);
    expect(s.safeParse({ type: "source", connected: false, reason: "gone" }).success).toBe(false);
    expect(s.safeParse({ type: "source", connected: false, port: 35031 }).success).toBe(false);
  });
  test("a frame and an error parse", () => {
    expect(s.safeParse({ type: "frame", seq: 1, jpeg: "AA", width: 1, height: 2 }).success).toBe(
      true,
    );
    expect(s.safeParse({ type: "error", code: "nope" }).success).toBe(false);
  });
});
