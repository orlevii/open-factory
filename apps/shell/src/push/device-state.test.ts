import { describe, expect, test } from "vitest";
import { type DeviceEnv, deviceState, platformOf, unsupportedReason } from "./device-state.ts";

const IOS_SAFARI =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 17_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.2 Mobile/15E148 Safari/604.1";
const ANDROID =
  "Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 Chrome/120 Mobile Safari/537.36";
const DESKTOP = "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 Chrome/120 Safari/537.36";

const env = (patch: Partial<DeviceEnv> = {}): DeviceEnv => ({
  ua: DESKTOP,
  touchPoints: 0,
  secure: true,
  standalone: false,
  hasSw: true,
  hasPush: true,
  permission: "default",
  ...patch,
});

describe("deviceState", () => {
  test("on needs the setting and the granted permission", () => {
    expect(deviceState(true, env({ permission: "granted" }))).toBe("on");
    expect(deviceState(false, env({ permission: "granted" }))).toBe("off");
    expect(deviceState(true, env({ permission: "default" }))).toBe("off");
    expect(deviceState(false, env())).toBe("off");
  });

  test("denied is blocked, whatever the setting", () => {
    expect(deviceState(true, env({ permission: "denied" }))).toBe("blocked");
    expect(deviceState(false, env({ permission: "denied" }))).toBe("blocked");
  });

  test("iOS in the browser is install-first, the installed app is not", () => {
    // Safari in a tab has no Notification or PushManager at all: install-first comes before the API checks.
    const tab = env({ ua: IOS_SAFARI, hasPush: false, permission: "unsupported" });
    expect(deviceState(false, tab)).toBe("install-first");
    expect(
      deviceState(false, { ...tab, standalone: true, hasPush: true, permission: "default" }),
    ).toBe("off");
  });

  test("an iPad that sends a Mac UA is told apart by touch", () => {
    const mac =
      "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Version/17.2 Safari/605.1.15";
    expect(deviceState(false, env({ ua: mac, touchPoints: 5, hasPush: false }))).toBe(
      "install-first",
    );
    expect(deviceState(false, env({ ua: mac, touchPoints: 0 }))).toBe("off");
  });

  test("no service worker, push or Notification, or an insecure page, is unsupported", () => {
    expect(deviceState(true, env({ hasSw: false }))).toBe("unsupported");
    expect(deviceState(true, env({ hasPush: false }))).toBe("unsupported");
    expect(deviceState(true, env({ permission: "unsupported" }))).toBe("unsupported");
    expect(deviceState(true, env({ secure: false, permission: "granted" }))).toBe("unsupported");
  });

  test("an iOS older than 16.4 is unsupported, with its reason", () => {
    const old = env({ ua: IOS_SAFARI.replace("17_2", "16_3") });
    expect(deviceState(false, old)).toBe("unsupported");
    expect(unsupportedReason(old)).toBe("old-ios");
    expect(unsupportedReason(env({ secure: false }))).toBe("insecure");
    expect(unsupportedReason(env({ hasPush: false }))).toBe("no-push");
  });

  test("the platform is read from the user agent", () => {
    expect(platformOf(IOS_SAFARI, 5)).toBe("ios");
    expect(platformOf(ANDROID, 5)).toBe("android");
    expect(platformOf(DESKTOP, 0)).toBe("desktop");
  });
});
