import { VIEWPORT_DEVICE_MAX } from "@open-factory/shared";
import { iosVersion } from "@/features/install/install-state";
import { deviceName } from "@/features/notifications/device-name";

/** This window's label for the audit (spec §4.2: "Mac · Chrome", "iPhone · Home Screen app"), as Settings names
 *  devices, cut to the wire's limit; "a browser" when the browser won't say. */
export function viewportDevice(): string {
  try {
    const name = deviceName();
    return name.length <= VIEWPORT_DEVICE_MAX
      ? name
      : name.slice(0, VIEWPORT_DEVICE_MAX).toWellFormed();
  } catch {
    return "a browser";
  }
}

/**
 * Which phone keyboard this is (browser spec §8.6), read on each call: `android` raises it with
 * `inputmode` and the VirtualKeyboard API on `focus{}`; `ios` (an iPhone, an iPad, any iOS browser) only
 * for a focus inside the tap, so it hit-tests on touchstart. Everything else is `other`, which takes the
 * iOS path (a focus in the tap works everywhere).
 */
export function platform(): "ios" | "android" | "other" {
  if (typeof navigator === "undefined") return "other";
  if (iosVersion(navigator.userAgent)) return "ios";
  if (/\bAndroid\b/.test(navigator.userAgent)) return "android";
  return "other";
}
