/**
 * Push subscriptions per workspace (spec §9.1, design §7.2–7.3). Each workspace has its own registration at
 * `/w/<host>/` and its own subscription, made with its own server's VAPID key and registered with that server only
 * (T9: a server must never receive another workspace's subscription). Mute = no subscription: a muted workspace is
 * never subscribed, and muting removes the subscription on the server and in the browser.
 *
 * The one permission ask is the current workspace's `pushManager.subscribe` in the Turn on tap (no separate
 * `Notification.requestPermission`). Safari takes the prompt only when `subscribe` is the first async step of the
 * gesture (T-19), and it needs an active registration and the server's key. So `prepare` registers the workspaces
 * and reads their keys ahead (when the Notifications UI mounts, or the notify strip shows), and `turnOn` then calls
 * `subscribe` before it awaits anything. Unprepared, it registers first, which Chrome and Firefox accept and Safari
 * may not.
 *
 * One workspace's failure never stops the others, and never marks it on: each call reports a result per workspace.
 * Nothing here logs or surfaces an endpoint or a key.
 *
 * Calls for one workspace run one at a time, and each decides on the record as it is when its turn comes (`current`),
 * never on the copy it was called with: a mute, a remove or the device switch made while a subscribe waited (on its
 * server's key, or behind another call) stops it, and an unsubscribe deletes the row the subscribe before it made.
 */
import { deletePush, subscribePush, testPush } from "~/lib/api.ts";
import type { AppSettings, Workspace } from "~/lib/store.ts";
import { registerWorkspace, unregisterWorkspace } from "./registrations.ts";
import { workspaceScope } from "./scope.ts";

/**
 * What a call did for one workspace: `on` (subscribed and registered with its server), `off` (the device is off),
 * `muted`, `signed-out` (no token to register with), `denied` (the permission isn't granted), `failed` (anything
 * else: no worker, no key, the browser or the server refused).
 */
export type PushResult = "on" | "off" | "muted" | "signed-out" | "denied" | "failed";

export type PushDeps = {
  /** The page's service worker container; undefined where the browser has none. */
  container(): ServiceWorkerContainer | undefined;
  /** The shell's calls with a bearer. */
  fetch: typeof fetch;
  permission(): NotificationPermission | "unsupported";
  /** The workspace's own server's VAPID public key (base64url), from its discovery; null when it can't be read. */
  keyOf(ws: Workspace): Promise<string | null>;
  /** Patches the workspace's record (in memory and the store). A workspace that is gone is left gone. */
  patch(host: string, patch: Partial<Workspace>): Promise<void>;
  /** The workspace's record as the page holds it now; undefined once it is removed (or before it is stored). */
  current(host: string): Workspace | undefined;
  settings: { app(): Promise<AppSettings>; setApp(patch: Partial<AppSettings>): Promise<void> };
  deviceName(): string;
  timeZone(): string;
  /** Sets the app badge from the store (after a mute, an unmute or a remove). */
  badge(): Promise<void>;
};

export type Push = {
  /** Registers each workspace that may notify and reads its key, so a later `turnOn` subscribes first thing. */
  prepare(list: readonly Workspace[]): Promise<void>;
  /** Subscribes one workspace with `key` and registers it with its server; resolves with the server's id. */
  subscribeWorkspace(ws: Workspace, key: string): Promise<string>;
  /** Deletes the server's row (errors swallowed), drops the browser's subscription, and forgets the id. */
  unsubscribeWorkspace(ws: Workspace): Promise<void>;
  /** The Turn on tap: the current workspace's `subscribe` first (the prompt), then the others in turn. */
  turnOn(
    current: Workspace,
    others: readonly Workspace[],
    keys?: Record<string, string>,
  ): Promise<Record<string, PushResult>>;
  /** The device switch: on subscribes every non-muted workspace (the first in `list` first), off unsubscribes all. */
  setDevice(on: boolean, list: readonly Workspace[]): Promise<Record<string, PushResult>>;
  mute(ws: Workspace): Promise<void>;
  /** Subscribes again when the device is on and the permission granted. */
  unmute(ws: Workspace): Promise<PushResult>;
  /** A workspace just stored (or signed in again): subscribed silently when the device is on and granted. */
  added(ws: Workspace): Promise<PushResult>;
  /** Unsubscribes and unregisters the workspace's worker; the caller then signs out and forgets it. */
  remove(ws: Workspace): Promise<void>;
  sendTest(ws: Workspace): Promise<"sent" | "stopped" | "error">;
};

/** A base64url VAPID key as the bytes `applicationServerKey` takes. */
export function keyBytes(base64url: string): Uint8Array<ArrayBuffer> {
  const b64 = base64url.replaceAll("-", "+").replaceAll("_", "/");
  const raw = atob(b64.padEnd(Math.ceil(b64.length / 4) * 4, "="));
  return Uint8Array.from(raw, (c) => c.charCodeAt(0));
}

/** The workspace's stored origin, when it is its host's own (`https://<host>`); a bearer goes nowhere else. */
function ownOrigin(ws: Workspace): string | null {
  try {
    const url = new URL(ws.origin);
    return url.origin === ws.origin && url.host === ws.host ? ws.origin : null;
  } catch {
    return null;
  }
}

/** The registration at exactly this workspace's scope (never the app's at `/`, whose scope covers it too). */
async function ownRegistration(
  container: ServiceWorkerContainer,
  host: string,
): Promise<ServiceWorkerRegistration | undefined> {
  const scope = new URL(workspaceScope(host), location.origin).href;
  const reg = await container.getRegistration(scope);
  return reg?.scope === scope ? reg : undefined;
}

const quietly = (p: Promise<unknown>) =>
  p.then(
    () => {},
    () => {},
  );

class Refused extends Error {
  constructor(readonly result: PushResult) {
    super(result);
  }
}

export function createPush(deps: PushDeps): Push {
  /** Registrations made active by `prepare`, so `turnOn` needs no await before `subscribe`. */
  const ready = new Map<string, ServiceWorkerRegistration>();
  /** Each server's key, read once per page. */
  const keys = new Map<string, string>();
  /** One operation at a time per workspace (a mute while it subscribes waits for it). Idle: runs at once. */
  const running = new Map<string, Promise<unknown>>();
  /**
   * The id each workspace's server gave its last subscription made here, until it is deleted: a remove's unsubscribe
   * deletes it even when the subscribe's patch found the record gone.
   */
  const ids = new Map<string, string>();

  function serial<T>(host: string, run: () => Promise<T>): Promise<T> {
    const prev = running.get(host);
    // No hop when idle: the Turn on tap's `subscribe` must be the first async step of the gesture.
    const p = prev ? prev.then(run, run) : run();
    const settled = p.then(
      () => {},
      () => {},
    );
    running.set(host, settled);
    void settled.then(() => {
      if (running.get(host) === settled) running.delete(host);
    });
    return p;
  }

  const container = () => {
    const c = deps.container();
    if (!c) throw new Refused("failed");
    return c;
  };

  async function keyFor(ws: Workspace, given?: Record<string, string>): Promise<string> {
    const known = given?.[ws.host] ?? keys.get(ws.host);
    if (known !== undefined) return known;
    const key = await deps.keyOf(ws).catch(() => null);
    if (!key) throw new Refused("failed");
    keys.set(ws.host, key);
    return key;
  }

  async function registration(host: string): Promise<ServiceWorkerRegistration> {
    const reg = ready.get(host) ?? (await registerWorkspace(host, container()));
    ready.set(host, reg);
    return reg;
  }

  /** Why this workspace isn't subscribed now, or null when it may be. Checked before anything is asked. */
  function blocker(ws: Workspace | undefined): PushResult | null {
    if (!ws) return "failed"; // removed
    if (ws.muted) return "muted";
    if (!ws.token) return "signed-out";
    if (ownOrigin(ws) === null) return "failed";
    return null;
  }

  /**
   * The browser's subscription with `key`: `subscribe` is the first call here (no await before it), so a caller
   * with the registration in hand asks in the tap. A subscription made with another key (the server's key changed)
   * is dropped and made again.
   */
  async function browserSubscribe(
    reg: ServiceWorkerRegistration,
    key: string,
  ): Promise<PushSubscription> {
    const options = { userVisibleOnly: true, applicationServerKey: keyBytes(key) };
    try {
      return await reg.pushManager.subscribe(options);
    } catch (error) {
      if (deps.permission() !== "granted") throw new Refused("denied");
      if (!(error instanceof DOMException && error.name === "InvalidStateError"))
        throw new Refused("failed");
      const old = await reg.pushManager.getSubscription();
      await quietly(old?.unsubscribe() ?? Promise.resolve());
      return reg.pushManager.subscribe(options).catch(() => {
        throw new Refused("failed");
      });
    }
  }

  /** Registers the browser's subscription with the workspace's own server, stores the id, and tells the worker. */
  async function register(
    ws: Workspace,
    reg: ServiceWorkerRegistration,
    sub: PushSubscription,
  ): Promise<string> {
    const origin = ownOrigin(ws);
    const json = sub.toJSON();
    const p256dh = json.keys?.p256dh;
    const auth = json.keys?.auth;
    const id =
      origin && ws.token && json.endpoint && p256dh && auth
        ? await subscribePush(
            origin,
            ws.token,
            {
              endpoint: json.endpoint,
              keys: { p256dh, auth },
              deviceName: deps.deviceName(),
              timeZone: deps.timeZone(),
            },
            deps.fetch,
          )
        : null;
    if (id === null) {
      // The server doesn't know it, so nothing would ever arrive: no subscription is kept (mute = no subscription).
      await quietly(sub.unsubscribe());
      throw new Refused("failed");
    }
    ids.set(ws.host, id);
    await deps.patch(ws.host, { pushSubscriptionId: id });
    // The worker tells its server it handles a dismiss push.
    reg.active?.postMessage({ type: "report-dismissable" });
    return id;
  }

  /**
   * Subscribes the workspace as its record is now. `silent` (no tap: an add, an unmute, the rest of a Turn on) also
   * needs the device on and the permission granted, as they are now.
   */
  async function subscribeOne(host: string, key: string, silent: boolean): Promise<string> {
    const ws = deps.current(host);
    const why = blocker(ws) ?? (silent ? await silentAllowed() : null);
    if (why !== null || !ws) throw new Refused(why ?? "failed");
    const reg = await registration(host);
    return register(ws, reg, await browserSubscribe(reg, key));
  }

  const subscribeWorkspace = (ws: Workspace, key: string) =>
    serial(ws.host, () => subscribeOne(ws.host, key, false));

  const resultOf = (error: unknown): PushResult =>
    error instanceof Refused ? error.result : "failed";

  /**
   * Deletes the server's row, drops the browser's subscription and forgets the id, from the record as it is now (a
   * subscribe that ran first stored its id there). A removed workspace's record is gone: `given` (the record it had)
   * stands in, with the id a subscribe made here since.
   */
  async function unsubscribeOne(given: Workspace): Promise<void> {
    const ws = deps.current(given.host) ?? given;
    const id = ws.pushSubscriptionId ?? ids.get(ws.host) ?? null;
    ids.delete(ws.host);
    const origin = ownOrigin(ws);
    if (id && ws.token && origin) await deletePush(origin, ws.token, id, deps.fetch);
    const c = deps.container();
    if (c) {
      await quietly(
        ownRegistration(c, ws.host)
          .then((reg) => reg?.pushManager.getSubscription())
          .then((sub) => sub?.unsubscribe()),
      );
    }
    if (ws.pushSubscriptionId !== null) await deps.patch(ws.host, { pushSubscriptionId: null });
  }

  const unsubscribeWorkspace = (ws: Workspace) => serial(ws.host, () => unsubscribeOne(ws));

  /** Subscribes `rest` one after another; a failure is that workspace's result only. */
  async function subscribeRest(
    rest: readonly Workspace[],
    given: Record<string, string> | undefined,
    results: Record<string, PushResult>,
  ) {
    for (const ws of rest) {
      const why = blocker(ws);
      if (why !== null) {
        results[ws.host] = why;
        continue;
      }
      try {
        const key = await keyFor(ws, given);
        await serial(ws.host, () => subscribeOne(ws.host, key, true));
        results[ws.host] = "on";
      } catch (error) {
        results[ws.host] = resultOf(error);
      }
    }
  }

  async function turnOn(
    current: Workspace,
    others: readonly Workspace[],
    given?: Record<string, string>,
  ): Promise<Record<string, PushResult>> {
    const results: Record<string, PushResult> = {};
    const all = [current, ...others.filter((w) => w.host !== current.host)];
    // The first workspace that may notify asks: the current one unless it is muted or signed out.
    const first = all.find((w) => blocker(w) === null);
    for (const w of all) {
      const why = blocker(w);
      if (why !== null) results[w.host] = why;
    }
    if (first !== undefined) {
      try {
        // With `prepare` done, both are in hand and `subscribe` is the first await of the tap.
        const key = given?.[first.host] ?? keys.get(first.host) ?? (await keyFor(first, given));
        const prepared = ready.get(first.host);
        await serial(first.host, async () => {
          // The record as it is now, read without an await: `subscribe` stays the tap's first async step.
          const ws = deps.current(first.host);
          const why = blocker(ws);
          if (why !== null || !ws) throw new Refused(why ?? "failed");
          const reg = prepared ?? (await registration(first.host));
          return register(ws, reg, await browserSubscribe(reg, key));
        });
        results[first.host] = "on";
      } catch (error) {
        results[first.host] = resultOf(error);
      }
    }
    const permission = deps.permission();
    if (permission !== "granted") {
      // Denied (or the prompt dismissed): asked once, nothing else is tried, and the device stays off.
      const rest: PushResult = permission === "denied" ? "denied" : "off";
      for (const w of all) results[w.host] ??= rest;
      return results;
    }
    await deps.settings.setApp({ notifyDevice: true });
    await subscribeRest(
      all.filter((w) => w !== first && results[w.host] === undefined),
      given,
      results,
    );
    return results;
  }

  async function setDevice(
    on: boolean,
    list: readonly Workspace[],
  ): Promise<Record<string, PushResult>> {
    const [first, ...rest] = list;
    if (on) {
      if (first) return turnOn(first, rest);
      // No workspace to ask with: the switch is on once the permission is.
      if (deps.permission() === "granted") await deps.settings.setApp({ notifyDevice: true });
      return {};
    }
    // Off: every subscription goes; the mute flags stay as they are.
    await deps.settings.setApp({ notifyDevice: false });
    const results: Record<string, PushResult> = {};
    for (const ws of list) {
      await unsubscribeWorkspace(ws).catch(() => {});
      results[ws.host] = "off";
    }
    return results;
  }

  /** Whether a workspace may be subscribed without asking: the device is on and the permission granted. */
  async function silentAllowed(): Promise<PushResult | null> {
    if (deps.permission() !== "granted") return "denied";
    const app = await deps.settings.app();
    return app.notifyDevice ? null : "off";
  }

  async function silently(ws: Workspace): Promise<PushResult> {
    const why = blocker(deps.current(ws.host)) ?? (await silentAllowed());
    if (why !== null) return why;
    try {
      const key = await keyFor(ws);
      // Checked again in its turn: a mute, a remove or the device switch may have come while the key was read.
      await serial(ws.host, () => subscribeOne(ws.host, key, true));
      return "on";
    } catch (error) {
      return resultOf(error);
    }
  }

  return {
    async prepare(list) {
      const c = deps.container();
      if (!c) return;
      await Promise.all(
        list
          .filter((ws) => blocker(ws) === null)
          .map(async (ws) => {
            await quietly(keyFor(ws));
            // In turn, and not for a workspace removed meanwhile (its worker is unregistered for good).
            await quietly(
              serial(ws.host, async () => {
                if (deps.current(ws.host)) await registration(ws.host);
              }),
            );
          }),
      );
    },
    subscribeWorkspace,
    unsubscribeWorkspace,
    turnOn,
    setDevice,
    async mute(ws) {
      await unsubscribeWorkspace(ws).catch(() => {});
      await deps.badge();
    },
    async unmute(ws) {
      const result = await silently(ws);
      await deps.badge();
      return result;
    },
    added: silently,
    async remove(ws) {
      // One turn: unsubscribed, then the worker unregistered. A subscribe queued after it finds the record gone.
      await quietly(
        serial(ws.host, async () => {
          await quietly(unsubscribeOne(ws));
          ready.delete(ws.host);
          keys.delete(ws.host);
          const c = deps.container();
          if (c) await quietly(unregisterWorkspace(ws.host, c));
        }),
      );
      await deps.badge();
    },
    async sendTest(ws) {
      const origin = ownOrigin(ws);
      const c = deps.container();
      if (!origin || !ws.token || !c) return "error";
      const sub = await ownRegistration(c, ws.host)
        .then((reg) => reg?.pushManager.getSubscription())
        .catch(() => null);
      if (!sub) return "stopped";
      return testPush(origin, ws.token, sub.endpoint, deps.fetch);
    },
  };
}
