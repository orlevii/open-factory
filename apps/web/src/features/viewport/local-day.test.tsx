import { act, renderHook } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import { startOfLocalDay, useLocalDay } from "./clock";

afterEach(() => {
  vi.useRealTimers();
  Reflect.deleteProperty(document, "hidden");
});

const setHidden = (hidden: boolean) => {
  Object.defineProperty(document, "hidden", { configurable: true, get: () => hidden });
  document.dispatchEvent(new Event("visibilitychange"));
};

test("startOfLocalDay is the local midnight that starts the day", () => {
  const d = new Date(2026, 11, 9, 23, 59, 30);
  expect(new Date(startOfLocalDay(d.getTime()))).toEqual(new Date(2026, 11, 9));
});

test("useLocalDay moves to the new day at local midnight, once, and stays put within a day", () => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
  vi.setSystemTime(new Date(2026, 11, 9, 23, 58));
  let renders = 0;
  const { result } = renderHook(() => {
    renders++;
    return useLocalDay();
  });
  expect(result.current).toBe(new Date(2026, 11, 9).getTime());
  const before = renders;
  act(() => vi.advanceTimersByTime(60_000)); // 23:59: same day, nothing re-renders
  expect(renders).toBe(before);
  act(() => vi.advanceTimersByTime(2 * 60_000)); // past midnight
  expect(result.current).toBe(new Date(2026, 11, 10).getTime());
  act(() => vi.advanceTimersByTime(24 * 3600_000)); // and the next midnight: re-armed
  expect(result.current).toBe(new Date(2026, 11, 11).getTime());
});

test("useLocalDay rereads the day when the tab becomes visible (a sleeping laptop's timer drifts)", () => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
  vi.setSystemTime(new Date(2026, 11, 9, 22, 0));
  const { result } = renderHook(() => useLocalDay());
  act(() => setHidden(true));
  // Time jumps without the timer firing, as on a laptop waking.
  vi.setSystemTime(new Date(2026, 11, 10, 8, 0));
  act(() => setHidden(false));
  expect(result.current).toBe(new Date(2026, 11, 10).getTime());
});
