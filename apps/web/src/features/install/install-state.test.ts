import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { readHint } from "./hint-policy";

const ANDROID =
  "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Mobile Safari/537.36";
const iphone = (v: string) =>
  `Mozilla/5.0 (iPhone; CPU iPhone OS ${v.replace(".", "_")} like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/${v} Mobile/15E148 Safari/604.1`;
const FIREFOX = "Mozilla/5.0 (X11; Linux x86_64; rv:127.0) Gecko/20100101 Firefox/127.0";
const IPAD_DESKTOP =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Safari/605.1.15";

function env(ua: string, opts: { standalone?: boolean; touch?: number } = {}) {
  vi.stubGlobal("navigator", {
    userAgent: ua,
    maxTouchPoints: opts.touch ?? 0,
    standalone: opts.standalone,
  });
  vi.stubGlobal(
    "matchMedia",
    (q: string) =>
      ({
        matches: false,
        media: q,
        addEventListener() {},
        removeEventListener() {},
      }) as unknown as MediaQueryList,
  );
}

function promptEvent(outcome: "accepted" | "dismissed" = "accepted") {
  const e = new Event("beforeinstallprompt", { cancelable: true });
  const prompt = vi.fn(async () => {});
  Object.assign(e, { prompt, userChoice: Promise.resolve({ outcome, platform: "web" }) });
  return { e, prompt };
}

async function load() {
  vi.resetModules();
  const mod = await import("./install-state");
  mod.startInstallWatch();
  return mod;
}

beforeEach(() => localStorage.clear());
afterEach(() => vi.unstubAllGlobals());

describe("install kind", () => {
  test.each([
    ["Android Chrome after the event", ANDROID, {}, true, "prompt", false],
    ["iPhone Safari 17", iphone("17.0"), {}, false, "ios", false],
    ["iPhone Safari 16.3", iphone("16.3"), {}, false, "none", false],
    ["iPhone in standalone", iphone("17.0"), { standalone: true }, false, "none", true],
    ["desktop Firefox", FIREFOX, {}, false, "none", false],
    ["iPad with a desktop UA and touch", IPAD_DESKTOP, { touch: 5 }, false, "ios", false],
    ["a Mac without touch", IPAD_DESKTOP, {}, false, "none", false],
  ] as const)("%s", async (_n, ua, opts, fire, kind, installed) => {
    env(ua, opts);
    const { useInstall } = await load();
    const { result } = renderHook(() => useInstall());
    if (fire) act(() => void window.dispatchEvent(promptEvent().e));
    expect(result.current).toEqual({ kind, installed });
  });

  test("beforeinstallprompt is cancelled so the browser mini-bar stays away", async () => {
    env(ANDROID);
    await load();
    const { e } = promptEvent();
    window.dispatchEvent(e);
    expect(e.defaultPrevented).toBe(true);
  });

  test("matchMedia standalone counts as installed", async () => {
    env(ANDROID);
    vi.stubGlobal("matchMedia", (q: string) => ({
      matches: q === "(display-mode: standalone)",
      addEventListener() {},
      removeEventListener() {},
    }));
    const { isStandalone } = await load();
    expect(isStandalone()).toBe(true);
  });
});

describe("iosVersion", () => {
  test("reads iPhone and touch-iPad versions, nothing else", async () => {
    env(FIREFOX);
    const { iosVersion } = await load();
    expect(iosVersion(iphone("17.2"))).toEqual([17, 2]);
    expect(iosVersion(iphone("16.3"))).toEqual([16, 3]);
    expect(iosVersion(ANDROID)).toBeUndefined();
    expect(iosVersion(IPAD_DESKTOP)).toBeUndefined();
  });
});

describe("promptInstall", () => {
  test("resolves accepted when the user accepts, calling the stashed prompt", async () => {
    env(ANDROID);
    const { promptInstall } = await load();
    const { e, prompt } = promptEvent("accepted");
    window.dispatchEvent(e);
    await expect(promptInstall()).resolves.toBe("accepted");
    expect(prompt).toHaveBeenCalledTimes(1);
  });

  test("promptInstall resolves dismissed when the native dialog is dismissed", async () => {
    env(ANDROID);
    const { promptInstall, useInstall } = await load();
    const { result } = renderHook(() => useInstall());
    act(() => void window.dispatchEvent(promptEvent("dismissed").e));
    await expect(promptInstall()).resolves.toBe("dismissed");
    // the event is single-use
    await act(async () => {});
    expect(result.current.kind).toBe("none");
  });

  test("resolves dismissed when there is nothing to prompt", async () => {
    env(FIREFOX);
    const { promptInstall } = await load();
    await expect(promptInstall()).resolves.toBe("dismissed");
  });
});

describe("appinstalled", () => {
  test("appinstalled marks installed and ends the hint", async () => {
    env(ANDROID);
    const { useInstall } = await load();
    const { result } = renderHook(() => useInstall());
    act(() => void window.dispatchEvent(promptEvent().e));
    act(() => void window.dispatchEvent(new Event("appinstalled")));
    expect(result.current).toEqual({ kind: "none", installed: true });
    expect(readHint("bwn-install-hint").done).toBe(true);
  });
});

describe("startInstallWatch", () => {
  test("records today once per load, however often it is called", async () => {
    env(ANDROID);
    const mod = await load();
    mod.startInstallWatch();
    mod.startInstallWatch();
    expect(readHint("bwn-install-hint").days).toHaveLength(1);
  });
});
