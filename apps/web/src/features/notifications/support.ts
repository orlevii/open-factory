import { iosVersion, isStandalone } from "../install/install-state";

export type Unsupported = "insecure" | "old-ios" | "no-push";
export type Support =
  | { kind: "ok" }
  | { kind: "install-first" }
  | { kind: "unsupported"; reason: Unsupported };
export type Platform = "ios" | "android" | "desktop";

type Env = {
  ua: string;
  secure: boolean;
  standalone: boolean;
  hasSw: boolean;
  hasPush: boolean;
  hasNotification: boolean;
};

const liveEnv = (): Env => ({
  ua: navigator.userAgent,
  secure: window.isSecureContext !== false,
  standalone: isStandalone(),
  hasSw: "serviceWorker" in navigator,
  hasPush: "PushManager" in window,
  hasNotification: typeof Notification !== "undefined",
});

/** Whether this browser can take Web Push, in the order the design tells the reasons (PWA design §3). */
export function detectSupport(env: Env = liveEnv()): Support {
  if (!env.secure) return { kind: "unsupported", reason: "insecure" };
  const ios = iosVersion(env.ua);
  if (ios && (ios[0] < 16 || (ios[0] === 16 && ios[1] < 4)))
    return { kind: "unsupported", reason: "old-ios" };
  if (ios && !env.standalone) return { kind: "install-first" };
  if (!env.hasSw || !env.hasPush || !env.hasNotification)
    return { kind: "unsupported", reason: "no-push" };
  return { kind: "ok" };
}

export function platformOf(ua: string = navigator.userAgent): Platform {
  if (iosVersion(ua)) return "ios";
  return /\bAndroid\b/.test(ua) ? "android" : "desktop";
}
