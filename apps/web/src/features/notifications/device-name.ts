import { ago } from "@/features/settings/shared";
import { iosVersion, isStandalone } from "../install/install-state";

type Hints = { model?: string; mobile?: boolean; formFactors?: string[] };
type Env = { ua: string; standalone: boolean; hints?: Hints };

/** Chromium's client hints, where the browser has them; undefined elsewhere (Firefox, Safari). */
function liveHints(): Hints | undefined {
  const data = (navigator as Navigator & { userAgentData?: { mobile?: boolean } }).userAgentData;
  return data ? { ...(data.mobile === undefined ? {} : { mobile: data.mobile }) } : undefined;
}

function deviceOf(ua: string, hints?: Hints): string {
  if (iosVersion(ua)) return /\biPad\b|\bMacintosh\b/.test(ua) ? "iPad" : "iPhone";
  if (/\bAndroid\b/.test(ua)) {
    if (hints?.model) return hints.model;
    const tablet =
      hints?.formFactors?.includes("Tablet") ||
      hints?.mobile === false ||
      (hints?.mobile === undefined && !/\bMobile\b/.test(ua));
    return tablet ? "Android tablet" : "Android phone";
  }
  if (/\bWindows\b/.test(ua)) return "Windows PC";
  if (/\bCrOS\b/.test(ua)) return "Chromebook";
  if (/\bMacintosh\b/.test(ua)) return "Mac";
  if (/\bLinux\b/.test(ua)) return "Linux";
  return "Computer";
}

function browserOf(ua: string): string {
  if (/\b(?:Edg|EdgA|EdgiOS)\//.test(ua)) return "Edge";
  if (/\b(?:Firefox|FxiOS)\//.test(ua)) return "Firefox";
  if (/\b(?:Chrome|CriOS)\//.test(ua)) return "Chrome";
  return "Safari";
}

/** "Mac · Chrome": what Settings lists this browser as. An iPhone or iPad Home Screen app is named for that, not Safari. */
export function deviceName(
  env: Env = { ua: navigator.userAgent, standalone: isStandalone(), hints: liveHints() },
): string {
  const ios = iosVersion(env.ua) !== undefined;
  const app = ios && env.standalone ? "Home Screen app" : browserOf(env.ua);
  return `${deviceOf(env.ua, env.hints)} · ${app}`;
}

/** The second and later devices with one name read "Mac · Chrome (2)", in list order. */
export function labelDevices<T extends { deviceName: string }>(
  list: T[],
): (T & { label: string })[] {
  const seen = new Map<string, number>();
  return list.map((d) => {
    const n = (seen.get(d.deviceName) ?? 0) + 1;
    seen.set(d.deviceName, n);
    return { ...d, label: n === 1 ? d.deviceName : `${d.deviceName} (${n})` };
  });
}

const WEEK = 7 * 86_400_000;
export function lastNotifiedLabel(iso: string | null, now = Date.now()): string {
  if (iso === null) return "Not notified yet";
  if (now - new Date(iso).getTime() < WEEK) return `Last notified ${ago(iso, now)}`;
  return `Last notified ${new Date(iso).toLocaleDateString("en-US", { month: "short", day: "numeric" })}`;
}
