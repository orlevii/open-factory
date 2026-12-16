/**
 * The app menu's Install app (design §2.5): Chromium fires `beforeinstallprompt` once the app can be installed. The
 * shell holds it back (no browser banner) and keeps it, and Install app shows it. Captured from start-up (main.tsx),
 * since it can fire before the layout mounts. Other browsers never fire it, so they never offer the item.
 */
import { useCallback, useSyncExternalStore } from "react";
import { isInstalled } from "./installed.ts";

type InstallPromptEvent = Event & { prompt(): Promise<unknown> };

let stashed: InstallPromptEvent | null = null;
const listeners = new Set<() => void>();
const changed = () => {
  for (const fn of listeners) fn();
};

/** Starts keeping the prompt (and forgets it once the app is installed). Returns the stop. */
export function captureInstallPrompt(target: Window = window): () => void {
  const onPrompt = (e: Event) => {
    if (typeof (e as Partial<InstallPromptEvent>).prompt !== "function") return;
    e.preventDefault();
    stashed = e as InstallPromptEvent;
    changed();
  };
  const onInstalled = () => {
    stashed = null;
    changed();
  };
  target.addEventListener("beforeinstallprompt", onPrompt);
  target.addEventListener("appinstalled", onInstalled);
  return () => {
    target.removeEventListener("beforeinstallprompt", onPrompt);
    target.removeEventListener("appinstalled", onInstalled);
    stashed = null;
    changed();
  };
}

function subscribe(fn: () => void) {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}

export function useInstallPrompt(): { canInstall: boolean; install(): Promise<void> } {
  const prompt = useSyncExternalStore(subscribe, () => stashed);
  const install = useCallback(async () => {
    const e = stashed;
    if (e === null) return;
    // A prompt can be shown once; the browser fires a new one if the person dismisses it and may install later.
    stashed = null;
    changed();
    try {
      await e.prompt();
    } catch {
      // Already shown, or the browser refused it: nothing to say.
    }
  }, []);
  return { canInstall: prompt !== null && !isInstalled(), install };
}
