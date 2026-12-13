import { useSyncExternalStore } from "react";
import { decided, readHint, recordDay, writeHint } from "./hint-policy";

export type InstallKind = "prompt" | "ios" | "none";
export type InstallSnapshot = { kind: InstallKind; installed: boolean };

type PromptEvent = Event & {
  prompt(): Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
};

let stashed: PromptEvent | undefined;
let installedEvent = false;
let started = false;
let snapshot: InstallSnapshot = { kind: "none", installed: false };
const listeners = new Set<() => void>();

export function isStandalone(): boolean {
  if (typeof window === "undefined") return false;
  const nav = navigator as Navigator & { standalone?: boolean };
  return nav.standalone === true || !!window.matchMedia?.("(display-mode: standalone)").matches;
}

/** iPhone/iPad version; an iPad sends a Mac UA, so touch tells it from a Mac. */
export function iosVersion(ua?: string): [number, number] | undefined {
  if (typeof navigator === "undefined") return undefined;
  const s = ua ?? navigator.userAgent;
  const phone = /\b(?:iPhone|iPad|iPod)\b.*?\bOS (\d+)[._](\d+)/.exec(s);
  const m =
    phone ??
    (/\bMacintosh\b/.test(s) && navigator.maxTouchPoints > 1
      ? /\bVersion\/(\d+)\.(\d+)/.exec(s)
      : null);
  return m ? [Number(m[1]), Number(m[2])] : undefined;
}

/** Add to Home Screen from Safari needs 16.4; other iOS browsers do not offer the steps we show. */
function iosSafariCanInstall(): boolean {
  const v = iosVersion();
  if (!v) return false;
  if (/\b(?:CriOS|FxiOS|EdgiOS|OPiOS)\b/.test(navigator.userAgent)) return false;
  return v[0] > 16 || (v[0] === 16 && v[1] >= 4);
}

function compute(): InstallSnapshot {
  const installed = installedEvent || isStandalone();
  const kind: InstallKind = installed
    ? "none"
    : stashed
      ? "prompt"
      : iosSafariCanInstall()
        ? "ios"
        : "none";
  return kind === snapshot.kind && installed === snapshot.installed
    ? snapshot
    : { kind, installed };
}

function refresh() {
  const next = compute();
  if (next === snapshot) return;
  snapshot = next;
  for (const fn of listeners) fn();
}

/** Call before React mounts: `beforeinstallprompt` can fire first. Counts today once per load. */
export function startInstallWatch(): void {
  if (started || typeof window === "undefined") return;
  started = true;
  window.addEventListener("beforeinstallprompt", (e) => {
    e.preventDefault();
    stashed = e as PromptEvent;
    refresh();
  });
  window.addEventListener("appinstalled", () => {
    installedEvent = true;
    stashed = undefined;
    writeHint("bwn-install-hint", decided(readHint("bwn-install-hint")));
    refresh();
  });
  writeHint("bwn-install-hint", recordDay(readHint("bwn-install-hint"), new Date()));
  // The notify hint counts the days the installed app is used, so its first launch is already day one.
  if (isStandalone())
    writeHint("bwn-notify-hint", recordDay(readHint("bwn-notify-hint"), new Date()));
  refresh();
}

const subscribe = (fn: () => void) => {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
};
const server: InstallSnapshot = { kind: "none", installed: false };

export function useInstall(): InstallSnapshot {
  return useSyncExternalStore(
    subscribe,
    () => snapshot,
    () => server,
  );
}

/** Must run from a click. The browser allows each stashed event one prompt. */
export async function promptInstall(): Promise<"accepted" | "dismissed"> {
  const e = stashed;
  if (!e) return "dismissed";
  stashed = undefined;
  try {
    await e.prompt();
    const { outcome } = await e.userChoice;
    return outcome;
  } catch {
    return "dismissed";
  } finally {
    refresh();
  }
}

let addToHomeOpen = false;
const addToHomeListeners = new Set<() => void>();
function setAddToHome(next: boolean) {
  if (addToHomeOpen === next) return;
  addToHomeOpen = next;
  for (const fn of addToHomeListeners) fn();
}

/** Opens the iPhone Add to Home Screen steps (the strip's "Show me", the menu row, the Notifications sheet). */
export function openAddToHome(): void {
  setAddToHome(true);
}
export function closeAddToHome(): void {
  setAddToHome(false);
}

const subscribeAddToHome = (fn: () => void) => {
  addToHomeListeners.add(fn);
  return () => {
    addToHomeListeners.delete(fn);
  };
};

export function useAddToHomeOpen(): boolean {
  return useSyncExternalStore(
    subscribeAddToHome,
    () => addToHomeOpen,
    () => false,
  );
}
