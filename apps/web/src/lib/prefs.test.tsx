import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { usePref } from "./prefs";

const parseBool = (r: string) => (r === "1" ? true : r === "0" ? false : undefined);
const ser = (v: boolean) => (v ? "1" : "0");

beforeEach(() => localStorage.clear());
afterEach(() => vi.restoreAllMocks());

test("usePref reads, writes and follows other tabs", () => {
  const { result } = renderHook(() => usePref("bwn-x", false, parseBool, ser));
  expect(result.current[0]).toBe(false);
  act(() => result.current[1](true));
  expect(localStorage.getItem("bwn-x")).toBe("1");
  expect(result.current[0]).toBe(true);
  act(() => {
    localStorage.setItem("bwn-x", "0");
    window.dispatchEvent(new StorageEvent("storage", { key: "bwn-x" }));
  });
  expect(result.current[0]).toBe(false);
});

test("usePref notifies other hooks on the same key in this tab", () => {
  const a = renderHook(() => usePref("bwn-y", false, parseBool, ser));
  const b = renderHook(() => usePref("bwn-y", false, parseBool, ser));
  act(() => a.result.current[1](true));
  expect(b.result.current[0]).toBe(true);
});

test("usePref survives a throwing localStorage", () => {
  vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
    throw new Error("blocked");
  });
  vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
    throw new Error("blocked");
  });
  const { result } = renderHook(() => usePref("bwn-z", "fb", (r) => r));
  expect(result.current[0]).toBe("fb");
  expect(() => act(() => result.current[1]("v"))).not.toThrow();
});

test("usePref falls back when the stored value does not parse or validate", () => {
  localStorage.setItem("bwn-j", "{not json");
  const parse = (r: string) => {
    const v = JSON.parse(r);
    return Array.isArray(v) ? (v as string[]) : undefined;
  };
  const { result } = renderHook(() => usePref<string[]>("bwn-j", [], parse, JSON.stringify));
  expect(result.current[0]).toEqual([]);
  act(() => {
    localStorage.setItem("bwn-j", '{"a":1}');
    window.dispatchEvent(new StorageEvent("storage", { key: "bwn-j" }));
  });
  expect(result.current[0]).toEqual([]);
});

test("usePref keeps a stable setter and a stable parsed value across rerenders", () => {
  localStorage.setItem("bwn-s", "[1]");
  const parse = (r: string) => JSON.parse(r) as number[];
  const { result, rerender } = renderHook(() => usePref<number[]>("bwn-s", [], parse));
  const [value, set] = result.current;
  rerender();
  expect(result.current[0]).toBe(value);
  expect(result.current[1]).toBe(set);
});

test("usePref reads the current value after every subscriber left and another tab wrote", () => {
  localStorage.setItem("bwn-r", "1");
  const first = renderHook(() => usePref("bwn-r", false, parseBool, ser));
  expect(first.result.current[0]).toBe(true);
  first.unmount();
  localStorage.setItem("bwn-r", "0");
  const second = renderHook(() => usePref("bwn-r", false, parseBool, ser));
  expect(second.result.current[0]).toBe(false);
});

test("usePref re-derives when only the key changes, even if both keys hold the same string", () => {
  localStorage.setItem("bwn-k1", "7");
  localStorage.setItem("bwn-k2", "7");
  const { result, rerender } = renderHook(
    ({ k, parse }: { k: string; parse: (r: string) => number }) => usePref(k, 0, parse),
    { initialProps: { k: "bwn-k1", parse: (r: string) => Number(r) } },
  );
  expect(result.current[0]).toBe(7);
  rerender({ k: "bwn-k2", parse: (r: string) => Number(r) * 2 });
  expect(result.current[0]).toBe(14);
});

test("usePref keeps the parsed value's identity across an unrelated cross-tab clear", () => {
  localStorage.setItem("bwn-i", "[1]");
  const { result } = renderHook(() => usePref<number[]>("bwn-i", [], (r) => JSON.parse(r)));
  const before = result.current[0];
  act(() => {
    window.dispatchEvent(new StorageEvent("storage", { key: null }));
  });
  expect(result.current[0]).toBe(before);
});
