import { afterEach, describe, expect, test, vi } from "vitest";
import { LIVE_FRAMES_DESKTOP, LIVE_FRAMES_PHONE, liveFrameCap } from "./limits.ts";
import { touchLru } from "./lru.ts";

describe("touchLru", () => {
  test("touching a 6th host evicts the least recent", () => {
    const live = ["e", "d", "c", "b", "a"];
    expect(touchLru(live, "f", 5)).toEqual({ live: ["f", "e", "d", "c", "b"], evicted: ["a"] });
  });

  test("touching an existing host moves it first and evicts nothing", () => {
    expect(touchLru(["e", "d", "c", "b", "a"], "c", 5)).toEqual({
      live: ["c", "e", "d", "b", "a"],
      evicted: [],
    });
  });

  test("a lower cap evicts every host beyond it, least recent last", () => {
    expect(touchLru(["d", "c", "b", "a"], "e", 3)).toEqual({
      live: ["e", "d", "c"],
      evicted: ["b", "a"],
    });
  });

  test("the input is not changed", () => {
    const live = Object.freeze(["b", "a"]);
    touchLru(live, "c", 2);
    expect(live).toEqual(["b", "a"]);
  });
});

describe("liveFrameCap", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  const media = (coarse: boolean) =>
    vi.fn((query: string) => ({ matches: coarse && query === "(pointer: coarse)" }));

  test("a desktop keeps five frames", () => {
    vi.stubGlobal("matchMedia", media(false));
    vi.spyOn(window, "innerWidth", "get").mockReturnValue(1280);
    expect(liveFrameCap()).toBe(LIVE_FRAMES_DESKTOP);
    expect(LIVE_FRAMES_DESKTOP).toBe(5);
  });

  test("a coarse pointer keeps three", () => {
    vi.stubGlobal("matchMedia", media(true));
    vi.spyOn(window, "innerWidth", "get").mockReturnValue(1280);
    expect(liveFrameCap()).toBe(LIVE_FRAMES_PHONE);
    expect(LIVE_FRAMES_PHONE).toBe(3);
  });

  test("a viewport under 768px keeps three", () => {
    vi.stubGlobal("matchMedia", media(false));
    vi.spyOn(window, "innerWidth", "get").mockReturnValue(767);
    expect(liveFrameCap()).toBe(LIVE_FRAMES_PHONE);
  });
});
