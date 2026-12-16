import { expect, test } from "vitest";
import { createFixedWindowLimiter } from "./fixed-window.ts";

test("a key is refused past the limit, and allowed again once its window ends", () => {
  let now = 1_000;
  const limiter = createFixedWindowLimiter({ limit: 2, windowMs: 60_000, now: () => now });
  expect(limiter.hit("a")).toBe(true);
  expect(limiter.hit("a")).toBe(true);
  expect(limiter.hit("a")).toBe(false);
  now += 59_999;
  expect(limiter.hit("a")).toBe(false);
  now += 1;
  expect(limiter.hit("a")).toBe(true);
});

test("each key has its own window", () => {
  const limiter = createFixedWindowLimiter({ limit: 1, windowMs: 60_000, now: () => 0 });
  expect(limiter.hit("a")).toBe(true);
  expect(limiter.hit("a")).toBe(false);
  expect(limiter.hit("b")).toBe(true);
});
