import { expect, test } from "vitest";
import { detectSupport, platformOf } from "./support";

const ANDROID =
  "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Mobile Safari/537.36";
const iphone = (v: string) =>
  `Mozilla/5.0 (iPhone; CPU iPhone OS ${v.replace(".", "_")} like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/${v} Mobile/15E148 Safari/604.1`;
const MAC_SAFARI =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Safari/605.1.15";
const FIREFOX = "Mozilla/5.0 (X11; Linux x86_64; rv:127.0) Gecko/20100101 Firefox/127.0";

const all = { secure: true, standalone: false, hasSw: true, hasPush: true, hasNotification: true };

test.each([
  ["Android Chrome", { ...all, ua: ANDROID }, { kind: "ok" }],
  ["desktop Firefox", { ...all, ua: FIREFOX }, { kind: "ok" }],
  [
    "iPhone 17 in the Home Screen app",
    { ...all, ua: iphone("17.4"), standalone: true },
    { kind: "ok" },
  ],
  ["iPhone 17 in Safari", { ...all, ua: iphone("17.4") }, { kind: "install-first" }],
  [
    "iPhone 16.3 anywhere",
    { ...all, ua: iphone("16.3"), standalone: true },
    { kind: "unsupported", reason: "old-ios" },
  ],
  [
    "http, not https",
    { ...all, ua: ANDROID, secure: false },
    { kind: "unsupported", reason: "insecure" },
  ],
  [
    "desktop Safari: Notification but no PushManager",
    { ...all, ua: MAC_SAFARI, hasPush: false },
    { kind: "unsupported", reason: "no-push" },
  ],
  [
    "no service worker",
    { ...all, ua: FIREFOX, hasSw: false },
    { kind: "unsupported", reason: "no-push" },
  ],
  [
    "no Notification",
    { ...all, ua: FIREFOX, hasNotification: false },
    { kind: "unsupported", reason: "no-push" },
  ],
])("%s", (_name, env, expected) => {
  expect(detectSupport(env)).toEqual(expected);
});

test.each([
  [iphone("17.4"), "ios"],
  [ANDROID, "android"],
  [FIREFOX, "desktop"],
  [MAC_SAFARI, "desktop"],
])("platformOf(%s) is %s", (ua, platform) => {
  expect(platformOf(ua)).toBe(platform);
});
