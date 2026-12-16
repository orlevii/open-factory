import { afterEach, expect, test, vi } from "vitest";
import { signLink, verifyLink } from "./signed-link.ts";

const ROOT = "a-root-secret-of-at-least-thirty-two-chars";
afterEach(() => vi.useRealTimers());

test("a signed link names its user for the same path and query, and no other", () => {
  const link = signLink(ROOT, "user-1", "/api/agents/x/files/raw?path=a.png");
  expect(verifyLink(ROOT, link)).toBe("user-1");
  expect(verifyLink(ROOT, link.replace("a.png", "b.png"))).toBeNull();
  expect(verifyLink(ROOT, link.replace("/files/raw", "/files/list"))).toBeNull();
  expect(verifyLink(ROOT, link.replace("user-1", "user-2"))).toBeNull();
  expect(verifyLink("another-root-secret-of-at-least-32-chars", link)).toBeNull();
});

test("a signed link stops working after its lifetime", () => {
  vi.useFakeTimers();
  const link = signLink(ROOT, "user-1", "/api/ws", 60);
  vi.advanceTimersByTime(59_000);
  expect(verifyLink(ROOT, link)).toBe("user-1");
  vi.advanceTimersByTime(2_000);
  expect(verifyLink(ROOT, link)).toBeNull();
});
