import { afterEach, expect, test, vi } from "vitest";
import { deviceName, labelDevices } from "./device-name";
import { lastNotifiedLabel } from "./last-notified";

const ANDROID =
  "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Mobile Safari/537.36";
const ANDROID_TABLET =
  "Mozilla/5.0 (Linux; Android 14; SM-X710) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36";
const iphone = (browser: string) =>
  `Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) ${browser} Mobile/15E148 Safari/604.1`;
const IPAD =
  "Mozilla/5.0 (iPad; CPU OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Mobile/15E148 Safari/604.1";
const MAC_CHROME =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36";
const WIN_EDGE =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36 Edg/126.0.0.0";
const LINUX_FIREFOX = "Mozilla/5.0 (X11; Linux x86_64; rv:127.0) Gecko/20100101 Firefox/127.0";

test.each([
  [{ ua: ANDROID, standalone: false }, "Android phone · Chrome"],
  [{ ua: ANDROID_TABLET, standalone: false, hints: { mobile: false } }, "Android tablet · Chrome"],
  [
    { ua: ANDROID, standalone: false, hints: { formFactors: ["Tablet"] } },
    "Android tablet · Chrome",
  ],
  [{ ua: ANDROID, standalone: false, hints: { model: "Pixel 8" } }, "Pixel 8 · Chrome"],
  [{ ua: iphone("Version/17.4"), standalone: false }, "iPhone · Safari"],
  [{ ua: iphone("Version/17.4"), standalone: true }, "iPhone · Home Screen app"],
  [{ ua: IPAD, standalone: false }, "iPad · Safari"],
  [{ ua: IPAD, standalone: true }, "iPad · Home Screen app"],
  [{ ua: MAC_CHROME, standalone: false }, "Mac · Chrome"],
  [{ ua: WIN_EDGE, standalone: false }, "Windows PC · Edge"],
  [{ ua: LINUX_FIREFOX, standalone: false }, "Linux · Firefox"],
  // An installed desktop or Android app is still named by its browser: the suffix is iOS-only.
  [{ ua: MAC_CHROME, standalone: true }, "Mac · Chrome"],
])("deviceName(%o) is %s", (env, name) => {
  expect(deviceName(env)).toBe(name);
});

test("devices with the same name get (2), (3) in list order", () => {
  const list = [
    { deviceName: "Mac · Chrome" },
    { deviceName: "iPhone · Safari" },
    { deviceName: "Mac · Chrome" },
    { deviceName: "Mac · Chrome" },
  ];
  expect(labelDevices(list).map((d) => d.label)).toEqual([
    "Mac · Chrome",
    "iPhone · Safari",
    "Mac · Chrome (2)",
    "Mac · Chrome (3)",
  ]);
});

const NOW = Date.parse("2026-12-02T12:00:00Z");
test.each([
  [null, "Not notified yet"],
  ["2026-11-30T12:00:00Z", "Last notified 2 days ago"],
  ["2026-11-22T12:00:00Z", "Last notified Nov 22"],
])("lastNotifiedLabel(%s) is %s", (iso, label) => {
  expect(lastNotifiedLabel(iso, NOW)).toBe(label);
});

afterEach(() => vi.unstubAllGlobals());

test("with no argument an iPhone Home Screen app is named for the app", () => {
  vi.stubGlobal("navigator", { userAgent: iphone("Version/17.4"), standalone: true });
  expect(deviceName()).toBe("iPhone · Home Screen app");
});
