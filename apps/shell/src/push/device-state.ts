/**
 * What this device can do about notifications (design §7.2, §7.3, §2.5): the one answer the notify strip, the
 * Notifications sheet, the app menu and the frames' `shell-state.notifications` all use. The ideas are apps/web's
 * `detectSupport` (the shell may not import it): iOS only allows push for the installed app, and in a Safari tab it
 * has no Notification or PushManager at all, so install-first is decided before the API checks.
 */
import { isInstalled } from "~/lib/installed.ts";

export type DeviceState = "on" | "off" | "blocked" | "install-first" | "unsupported";
export type Unsupported = "insecure" | "old-ios" | "no-push";
export type Platform = "ios" | "android" | "desktop";

/** What the answer is read from; a test passes its own. */
export type DeviceEnv = {
  ua: string;
  touchPoints: number;
  secure: boolean;
  standalone: boolean;
  hasSw: boolean;
  hasPush: boolean;
  /** "unsupported": the browser has no Notification. */
  permission: NotificationPermission | "unsupported";
};

export function liveEnv(): DeviceEnv {
  return {
    ua: navigator.userAgent,
    touchPoints: navigator.maxTouchPoints ?? 0,
    secure: window.isSecureContext !== false,
    standalone: isInstalled(),
    hasSw: "serviceWorker" in navigator,
    hasPush: "PushManager" in window,
    permission: typeof Notification === "undefined" ? "unsupported" : Notification.permission,
  };
}

/** iPhone/iPad version; an iPad sends a Mac UA, so touch tells it from a Mac. */
function iosVersion(ua: string, touchPoints: number): [number, number] | undefined {
  const phone = /\b(?:iPhone|iPad|iPod)\b.*?\bOS (\d+)[._](\d+)/.exec(ua);
  const m =
    phone ??
    (/\bMacintosh\b/.test(ua) && touchPoints > 1 ? /\bVersion\/(\d+)\.(\d+)/.exec(ua) : null);
  return m ? [Number(m[1]), Number(m[2])] : undefined;
}

export function platformOf(
  ua: string = navigator.userAgent,
  touchPoints = navigator.maxTouchPoints ?? 0,
): Platform {
  if (iosVersion(ua, touchPoints)) return "ios";
  return /\bAndroid\b/.test(ua) ? "android" : "desktop";
}

type Support =
  | { kind: "ok" }
  | { kind: "install-first" }
  | { kind: "unsupported"; reason: Unsupported };

function supportOf(env: DeviceEnv): Support {
  if (!env.secure) return { kind: "unsupported", reason: "insecure" };
  const ios = iosVersion(env.ua, env.touchPoints);
  if (ios && (ios[0] < 16 || (ios[0] === 16 && ios[1] < 4)))
    return { kind: "unsupported", reason: "old-ios" };
  if (ios && !env.standalone) return { kind: "install-first" };
  if (!env.hasSw || !env.hasPush || env.permission === "unsupported")
    return { kind: "unsupported", reason: "no-push" };
  return { kind: "ok" };
}

/** Why the device is unsupported (the sheet's help line); "no-push" for any other state. */
export function unsupportedReason(env: DeviceEnv = liveEnv()): Unsupported {
  const s = supportOf(env);
  return s.kind === "unsupported" ? s.reason : "no-push";
}

/**
 * `notifyDevice` is the device switch (AppSettings.notifyDevice). On is the switch AND the granted permission: a
 * permission taken back in the browser's settings turns the device off for every frame, and denied is blocked.
 */
export function deviceState(notifyDevice: boolean, env: DeviceEnv = liveEnv()): DeviceState {
  const support = supportOf(env);
  if (support.kind === "install-first") return "install-first";
  if (support.kind === "unsupported") return "unsupported";
  if (env.permission === "denied") return "blocked";
  return notifyDevice && env.permission === "granted" ? "on" : "off";
}
