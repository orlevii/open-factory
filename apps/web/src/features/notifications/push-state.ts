import {
  ApiError,
  apiFetch,
  type PushDevice,
  pushDeviceSchema,
  pushDevicesSchema,
  pushKeySchema,
} from "@open-factory/shared";
import { useSyncExternalStore } from "react";
import { z } from "zod";
import { serviceWorkerReady } from "@/lib/service-worker";
import { decided, readHint, writeHint } from "../install/hint-policy";
import { deviceName } from "./device-name";
import { detectSupport, type Platform, platformOf, type Unsupported } from "./support";

export type PushState =
  | { kind: "off" }
  | { kind: "turning-on"; waiting: boolean }
  | { kind: "on"; id: string }
  | { kind: "blocked"; platform: Platform }
  | { kind: "install-first" }
  | { kind: "unsupported"; reason: Unsupported }
  | { kind: "failed" }
  | { kind: "stopped" };

/** `"1"` means the user turned push on in this browser (never required: private windows may refuse storage). */
const FLAG = "of-push";
const flag = {
  get: () => {
    try {
      return localStorage.getItem(FLAG) === "1";
    } catch {
      return false;
    }
  },
  set: (on: boolean) => {
    try {
      if (on) localStorage.setItem(FLAG, "1");
      else localStorage.removeItem(FLAG);
    } catch {}
  },
};

let state: PushState = { kind: "off" };
const listeners = new Set<() => void>();
const set = (next: PushState) => {
  state = next;
  for (const fn of listeners) fn();
};
const subscribe = (fn: () => void) => {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
};
const off: PushState = { kind: "off" };

/** For code outside React that must act only while the switch is on. */
export const pushIsOn = () => state.kind === "on";

export function usePushState(): PushState {
  return useSyncExternalStore(
    subscribe,
    () => state,
    () => off,
  );
}

let settled = false;
const settleListeners = new Set<() => void>();
const markSettled = (next: boolean) => {
  if (settled === next) return;
  settled = next;
  for (const fn of settleListeners) fn();
};
/** False until the first sync after load (or sign-in) has read the browser and the server: until then the store's
 *  "off" is only its starting value, so the switch waits instead of flashing Off and then On. True at once where
 *  this browser can't take push (nothing will sync). */
export function useSyncSettled(): boolean {
  const done = useSyncExternalStore(
    (fn) => {
      settleListeners.add(fn);
      return () => {
        settleListeners.delete(fn);
      };
    },
    () => settled,
    () => false,
  );
  return done || detectSupport().kind !== "ok";
}

// A later call to sync, turn on or reset supersedes one still awaiting the network.
let epoch = 0;

function keyBytes(base64url: string): Uint8Array<ArrayBuffer> {
  const b64 = base64url.replaceAll("-", "+").replaceAll("_", "/");
  const raw = atob(b64.padEnd(Math.ceil(b64.length / 4) * 4, "="));
  return Uint8Array.from(raw, (c) => c.charCodeAt(0));
}
const sameBytes = (a: ArrayBuffer | null, b: Uint8Array) => {
  if (!a || a.byteLength !== b.length) return false;
  const x = new Uint8Array(a);
  return b.every((v, i) => v === x[i]);
};

async function manager(): Promise<PushManager> {
  const reg = await serviceWorkerReady();
  if (!reg) throw new Error("no service worker");
  return reg.pushManager;
}

const fetchKey = () => apiFetch("/api/push/key", { schema: pushKeySchema });
const fetchDevices = () => apiFetch("/api/push/subscriptions", { schema: pushDevicesSchema });

/** Subscribes the browser and tells the server; returns the server's id for this device. */
async function subscribeAndRegister(pm: PushManager, publicKey: string): Promise<string> {
  const sub = await pm.subscribe({
    userVisibleOnly: true,
    applicationServerKey: keyBytes(publicKey),
  });
  const { endpoint, keys } = sub.toJSON();
  const device = await apiFetch("/api/push/subscriptions", {
    method: "POST",
    body: {
      endpoint,
      keys,
      deviceName: deviceName(),
      timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    },
    schema: pushDeviceSchema,
  });
  return device.id;
}

const quietly = (p: Promise<unknown>) => p.catch(() => {});

/** The browser's subscription is replaced by one made with the server's key; the old server row goes too. */
async function resubscribe(
  pm: PushManager,
  publicKey: string,
  old: PushSubscription | null,
  devices: PushDevice[],
): Promise<string> {
  if (old) {
    const row = devices.find((d) => d.endpoint === old.endpoint);
    await quietly(old.unsubscribe());
    if (row)
      await quietly(
        apiFetch(`/api/push/subscriptions/${encodeURIComponent(row.id)}`, {
          method: "DELETE",
          schema: z.undefined(),
        }),
      );
  }
  return subscribeAndRegister(pm, publicKey);
}

let syncing: Promise<void> | undefined;
let syncAgain = false;
/**
 * Reads the browser, the server and the user's choice and sets the state (see the PWA plan, Task 19).
 * One sync at a time: a call during one in flight only asks for a single re-run after it.
 */
export function syncPush(): Promise<void> {
  if (syncing) {
    syncAgain = true;
    return syncing;
  }
  syncing = (async () => {
    do {
      syncAgain = false;
      await syncOnce();
    } while (syncAgain);
  })().finally(() => {
    syncing = undefined;
    markSettled(true);
  });
  return syncing;
}

async function syncOnce(): Promise<void> {
  if (state.kind === "turning-on") return;
  const mine = ++epoch;
  const support = detectSupport();
  if (support.kind === "install-first") return set({ kind: "install-first" });
  if (support.kind === "unsupported") return set({ kind: "unsupported", reason: support.reason });
  if (Notification.permission === "denied") return set({ kind: "blocked", platform: platformOf() });
  try {
    const pm = await manager();
    const [sub, key, list] = await Promise.all([pm.getSubscription(), fetchKey(), fetchDevices()]);
    if (mine !== epoch) return;
    const { publicKey } = key;
    const { devices } = list;
    if (sub) {
      const current = sameBytes(sub.options.applicationServerKey, keyBytes(publicKey));
      const row = devices.find((d) => d.endpoint === sub.endpoint);
      if (current && row) return set({ kind: "on", id: row.id });
      // An old key is replaced only where the switch is ours: this user's row, or turned on in this browser.
      if (!current && (row || flag.get())) return await remake(pm, publicKey, sub, devices, mine);
      // Removed elsewhere, pruned, or another user's: not ours to keep.
      await quietly(sub.unsubscribe());
      flag.set(false);
      return set(off);
    }
    if (flag.get() && Notification.permission === "granted")
      return await remake(pm, publicKey, null, devices, mine);
    set(off);
  } catch {
    // Offline or a server hiccup: keep what the screen shows; the next focus tries again.
  }
}

async function remake(
  pm: PushManager,
  publicKey: string,
  old: PushSubscription | null,
  devices: PushDevice[],
  mine: number,
) {
  try {
    const id = await resubscribe(pm, publicKey, old, devices);
    if (mine !== epoch) return;
    flag.set(true);
    set({ kind: "on", id });
  } catch {
    if (mine === epoch) set({ kind: "stopped" });
  }
}

/** Only from a click: the permission prompt needs one. */
export async function turnOn(): Promise<void> {
  if (state.kind === "turning-on") return;
  const support = detectSupport();
  if (support.kind !== "ok") return;
  const mine = ++epoch;
  set({ kind: "turning-on", waiting: true });
  let permission: NotificationPermission;
  try {
    permission = await Notification.requestPermission();
  } catch {
    permission = "default";
  }
  if (mine !== epoch) return;
  if (permission !== "granted") return set({ kind: "blocked", platform: platformOf() });
  set({ kind: "turning-on", waiting: false });
  try {
    const pm = await manager();
    const { publicKey } = await fetchKey();
    const id = await subscribeAndRegister(pm, publicKey);
    if (mine !== epoch) {
      // Signed out or turned off meanwhile: this subscription belongs to no one now.
      await quietly(pm.getSubscription().then((sub) => sub?.unsubscribe()));
      return;
    }
    flag.set(true);
    writeHint("of-notify-hint", decided(readHint("of-notify-hint")));
    set({ kind: "on", id });
  } catch {
    await quietly(manager().then((pm) => pm.getSubscription().then((sub) => sub?.unsubscribe())));
    flag.set(false);
    if (mine === epoch) set({ kind: "failed" });
  }
}

export async function turnOff(): Promise<void> {
  const id = state.kind === "on" ? state.id : undefined;
  ++epoch;
  if (id !== undefined) {
    await quietly(
      apiFetch(`/api/push/subscriptions/${encodeURIComponent(id)}`, {
        method: "DELETE",
        schema: z.undefined(),
      }),
    );
  }
  await quietly(manager().then((pm) => pm.getSubscription().then((sub) => sub?.unsubscribe())));
  flag.set(false);
  set(off);
}

export async function sendTest(): Promise<"sent" | "gone" | "error"> {
  try {
    const sub = await (await manager()).getSubscription();
    if (!sub) return "gone";
    await apiFetch("/api/push/test", {
      method: "POST",
      body: { endpoint: sub.endpoint },
      schema: z.undefined(),
    });
    return "sent";
  } catch (e) {
    // 404: not this user's device; 410: the push service dropped it. Either way it is gone.
    return e instanceof ApiError && (e.status === 404 || e.status === 410) ? "gone" : "error";
  }
}

/** Sign-out: forget the switch here and drop the browser subscription. The server row goes with the session. */
export async function resetPush(): Promise<void> {
  ++epoch;
  flag.set(false);
  markSettled(false);
  set(off);
  await quietly(manager().then((pm) => pm.getSubscription().then((sub) => sub?.unsubscribe())));
}

let watching = false;
/** The shell's half: sync now, then on every focus and permission change. The listeners are installed once. */
export function startPushWatch(): void {
  void syncPush();
  if (watching || typeof window === "undefined") return;
  watching = true;
  window.addEventListener("focus", () => void syncPush());
  void navigator.permissions
    ?.query({ name: "notifications" })
    .then((status) => {
      status.onchange = () => void syncPush();
    })
    .catch(() => {});
}
