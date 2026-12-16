import { act, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, test, vi } from "vitest";
import { captureInstallPrompt, useInstallPrompt } from "./install-prompt.ts";

/** A `beforeinstallprompt` as Chromium fires it: cancelable, with `prompt()`. */
function fire(prompt = vi.fn(async () => ({ outcome: "accepted" }))) {
  const e = Object.assign(new Event("beforeinstallprompt", { cancelable: true }), { prompt });
  act(() => {
    window.dispatchEvent(e);
  });
  return { e, prompt };
}

let stop: (() => void) | null = null;
afterEach(() => {
  stop?.();
  stop = null;
  vi.restoreAllMocks();
});

describe("the install prompt", () => {
  test("nothing captured: nothing to install", () => {
    stop = captureInstallPrompt();
    const { result } = renderHook(() => useInstallPrompt());
    expect(result.current.canInstall).toBe(false);
  });

  test("it is stashed (the browser's own banner held back) and offered", () => {
    stop = captureInstallPrompt();
    const { result } = renderHook(() => useInstallPrompt());
    const { e } = fire();
    expect(e.defaultPrevented).toBe(true);
    expect(result.current.canInstall).toBe(true);
  });

  test("Install shows the browser's prompt once; it can't be shown again", async () => {
    stop = captureInstallPrompt();
    const { result } = renderHook(() => useInstallPrompt());
    const { prompt } = fire();
    await act(() => result.current.install());
    expect(prompt).toHaveBeenCalledOnce();
    expect(result.current.canInstall).toBe(false);
    await act(() => result.current.install());
    expect(prompt).toHaveBeenCalledOnce();
  });

  test("a prompt that fails is swallowed", async () => {
    stop = captureInstallPrompt();
    const { result } = renderHook(() => useInstallPrompt());
    fire(vi.fn(async () => Promise.reject(new DOMException("no", "NotAllowedError"))));
    await expect(act(() => result.current.install())).resolves.toBeUndefined();
  });

  test("once installed it is not offered", () => {
    stop = captureInstallPrompt();
    const { result } = renderHook(() => useInstallPrompt());
    fire();
    act(() => {
      window.dispatchEvent(new Event("appinstalled"));
    });
    expect(result.current.canInstall).toBe(false);
  });

  test("not offered in the installed app, even with a prompt", () => {
    vi.spyOn(window, "matchMedia").mockImplementation(
      (q: string) =>
        ({ matches: q === "(display-mode: standalone)", media: q }) as unknown as MediaQueryList,
    );
    stop = captureInstallPrompt();
    const { result } = renderHook(() => useInstallPrompt());
    fire();
    expect(result.current.canInstall).toBe(false);
  });
});
