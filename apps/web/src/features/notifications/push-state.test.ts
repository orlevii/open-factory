import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { type Handler, json, mockApi } from "@/test/mock-api";
import { readHint } from "../install/hint-policy";

const ANDROID =
  "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Mobile Safari/537.36";
const IPHONE =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Mobile/15E148 Safari/604.1";
const OLD_IPHONE = IPHONE.replace("17_4", "16_3").replace("17.4", "16.3");

const KEY = Uint8Array.from([4, 1, 2, 3, 250, 251, 252, 253]);
const OTHER_KEY = Uint8Array.from([4, 9, 9, 9, 9, 9, 9, 9]);
const b64url = (b: Uint8Array) =>
  btoa(String.fromCharCode(...b))
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replace(/=+$/, "");

type Opts = {
  ua?: string;
  standalone?: boolean;
  secure?: boolean;
  hasPush?: boolean;
  permission?: NotificationPermission;
  request?: () => Promise<NotificationPermission>;
  /** The subscription the browser already holds. */
  existing?: { endpoint: string; key?: Uint8Array } | null;
  subscribeFails?: boolean;
};

/** Fakes only the browser's edges: Notification, the service worker's PushManager, window flags. */
function browser(o: Opts = {}) {
  let current: ReturnType<typeof makeSub> | null = null;
  let n = 0;
  const makeSub = (endpoint: string, key: Uint8Array) => {
    const sub = {
      endpoint,
      options: { applicationServerKey: key.slice().buffer },
      toJSON: () => ({ endpoint, keys: { p256dh: "p256dh-key", auth: "auth-secret" } }),
      unsubscribe: vi.fn(async () => {
        if (current === sub) current = null;
        return true;
      }),
    };
    return sub;
  };
  if (o.existing) current = makeSub(o.existing.endpoint, o.existing.key ?? KEY);
  const first = current;
  const pushManager = {
    getSubscription: vi.fn(async () => current),
    subscribe: vi.fn(async (opts: { applicationServerKey: Uint8Array }) => {
      if (o.subscribeFails) throw new Error("push service unreachable");
      n += 1;
      current = makeSub(`https://push.example/new-${n}`, new Uint8Array(opts.applicationServerKey));
      return current;
    }),
  };
  const FakeNotification = {
    permission: (o.permission ?? "default") as NotificationPermission,
    requestPermission: vi.fn(async () => {
      const result = (await o.request?.()) ?? "granted";
      FakeNotification.permission = result;
      return result;
    }),
  };
  vi.stubGlobal("Notification", FakeNotification);
  vi.stubGlobal("isSecureContext", o.secure ?? true);
  if (o.hasPush ?? true) vi.stubGlobal("PushManager", class {});
  else delete (globalThis as { PushManager?: unknown }).PushManager;
  vi.stubGlobal("navigator", {
    userAgent: o.ua ?? ANDROID,
    maxTouchPoints: 0,
    standalone: o.standalone,
    serviceWorker: { ready: Promise.resolve({ pushManager }) },
  });
  return { pushManager, Notification: FakeNotification, first, held: () => current };
}

type Device = { id: string; endpoint: string; deviceName: string; lastNotifiedAt: string | null };
const device = (id: string, endpoint: string): Device => ({
  id,
  endpoint,
  deviceName: "Android phone · Chrome",
  lastNotifiedAt: null,
});

function server(devices: Device[] = [], over: Record<string, Handler> = {}) {
  return mockApi({
    "GET /api/push/key": () => json({ publicKey: b64url(KEY) }),
    "GET /api/push/subscriptions": () => json({ devices }),
    "POST /api/push/subscriptions": (body) => {
      const b = body as { endpoint: string; deviceName: string };
      return json(
        { id: "dev-new", endpoint: b.endpoint, deviceName: b.deviceName, lastNotifiedAt: null },
        201,
      );
    },
    "DELETE /api/push/subscriptions/dev1": () => json(null, 204),
    "POST /api/push/test": () => json(null, 204),
    ...over,
  });
}

async function load() {
  vi.resetModules();
  const mod = await import("./push-state");
  const hook = renderHook(() => mod.usePushState());
  return { ...mod, state: () => hook.result.current };
}

beforeEach(() => localStorage.clear());
afterEach(() => vi.unstubAllGlobals());

describe("push state", () => {
  test("off when nothing was turned on", async () => {
    const b = browser({ permission: "default" });
    const api = server();
    const push = await load();
    await act(() => push.syncPush());
    expect(push.state()).toEqual({ kind: "off" });
    expect(b.pushManager.subscribe).not.toHaveBeenCalled();
    expect(api.calls.filter((c) => c.method !== "GET")).toEqual([]);
  });

  test("turning on waits for the browser, subscribes, registers the device and is on", async () => {
    let answer: (p: NotificationPermission) => void = () => {};
    const b = browser({ request: () => new Promise((r) => (answer = r)) });
    const api = server();
    const push = await load();
    let done: Promise<void> = Promise.resolve();
    act(() => {
      done = push.turnOn();
    });
    expect(push.state()).toEqual({ kind: "turning-on", waiting: true });
    await act(async () => {
      answer("granted");
      await done;
    });
    expect(push.state()).toEqual({ kind: "on", id: "dev-new" });
    expect(b.pushManager.subscribe).toHaveBeenCalledWith({
      userVisibleOnly: true,
      applicationServerKey: KEY,
    });
    const post = api.calls.find((c) => c.method === "POST" && c.url === "/api/push/subscriptions");
    expect(post?.body).toEqual({
      endpoint: "https://push.example/new-1",
      keys: { p256dh: "p256dh-key", auth: "auth-secret" },
      deviceName: "Android phone · Chrome",
      timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    });
    expect(localStorage.getItem("bwn-push")).toBe("1");
    expect(readHint("bwn-notify-hint").done).toBe(true);
  });

  test("a denied prompt is blocked with this platform", async () => {
    const b = browser({ request: async () => "denied" });
    server();
    const push = await load();
    await act(() => push.turnOn());
    expect(push.state()).toEqual({ kind: "blocked", platform: "android" });
    expect(b.pushManager.subscribe).not.toHaveBeenCalled();
    expect(localStorage.getItem("bwn-push")).toBeNull();
  });

  test("permission revoked later reads as blocked on the next sync", async () => {
    localStorage.setItem("bwn-push", "1");
    const b = browser({ permission: "granted", existing: { endpoint: "https://push.example/e" } });
    server([device("dev1", "https://push.example/e")]);
    const push = await load();
    await act(() => push.syncPush());
    expect(push.state()).toEqual({ kind: "on", id: "dev1" });
    b.Notification.permission = "denied";
    await act(() => push.syncPush());
    expect(push.state()).toEqual({ kind: "blocked", platform: "android" });
  });

  test("iPhone Safari outside the Home Screen is install-first", async () => {
    browser({ ua: IPHONE, standalone: false });
    server();
    const push = await load();
    await act(() => push.syncPush());
    expect(push.state()).toEqual({ kind: "install-first" });
  });

  test.each([
    ["insecure", { secure: false }],
    ["old-ios", { ua: OLD_IPHONE, standalone: true }],
    ["no-push", { hasPush: false }],
  ] as const)("a browser that can't push is unsupported: %s", async (reason, over) => {
    browser(over);
    const api = server();
    const push = await load();
    await act(() => push.syncPush());
    expect(push.state()).toEqual({ kind: "unsupported", reason });
    expect(api.calls).toEqual([]);
  });

  test("a server failure while turning on is failed and leaves no browser subscription", async () => {
    const b = browser();
    server([], {
      "POST /api/push/subscriptions": () => json({ error: { code: "boom", message: "boom" } }, 500),
    });
    const push = await load();
    await act(() => push.turnOn());
    expect(push.state()).toEqual({ kind: "failed" });
    expect(b.held()).toBeNull();
    expect(localStorage.getItem("bwn-push")).toBeNull();
  });

  test("a subscription the browser dropped is re-made silently; if that fails it is stopped", async () => {
    localStorage.setItem("bwn-push", "1");
    const b = browser({ permission: "granted", existing: null });
    server();
    const push = await load();
    await act(() => push.syncPush());
    expect(push.state()).toEqual({ kind: "on", id: "dev-new" });
    expect(b.pushManager.subscribe).toHaveBeenCalledOnce();
    expect(b.Notification.requestPermission).not.toHaveBeenCalled();

    browser({ permission: "granted", existing: null, subscribeFails: true });
    const failing = await load();
    await act(() => failing.syncPush());
    expect(failing.state()).toEqual({ kind: "stopped" });
  });

  test("a subscription made with an old server key is replaced silently", async () => {
    const b = browser({
      permission: "granted",
      existing: { endpoint: "https://push.example/old", key: OTHER_KEY },
    });
    const old = b.first;
    const api = server([device("dev-old", "https://push.example/old")], {
      "DELETE /api/push/subscriptions/dev-old": () => json(null, 204),
    });
    const push = await load();
    await act(() => push.syncPush());
    expect(push.state()).toEqual({ kind: "on", id: "dev-new" });
    expect(old?.unsubscribe).toHaveBeenCalled();
    expect(b.pushManager.subscribe).toHaveBeenCalledWith({
      userVisibleOnly: true,
      applicationServerKey: KEY,
    });
    expect(api.calls.some((c) => c.method === "DELETE" && c.url.endsWith("/dev-old"))).toBe(true);
  });

  test("a device removed elsewhere reads as off and its browser subscription is removed", async () => {
    localStorage.setItem("bwn-push", "1");
    const b = browser({ permission: "granted", existing: { endpoint: "https://push.example/e" } });
    const held = b.first;
    server([]);
    const push = await load();
    await act(() => push.syncPush());
    expect(push.state()).toEqual({ kind: "off" });
    expect(held?.unsubscribe).toHaveBeenCalled();
    expect(b.held()).toBeNull();
    expect(localStorage.getItem("bwn-push")).toBeNull();
  });

  test("another user's subscription left in this browser is removed and reads off", async () => {
    // The shared phone: the previous user's browser subscription, and this user's own device elsewhere.
    const b = browser({
      permission: "granted",
      existing: { endpoint: "https://push.example/theirs" },
    });
    const held = b.first;
    const api = server([device("mine", "https://push.example/my-laptop")]);
    const push = await load();
    await act(() => push.syncPush());
    expect(push.state()).toEqual({ kind: "off" });
    expect(held?.unsubscribe).toHaveBeenCalled();
    expect(api.calls.filter((c) => c.method !== "GET")).toEqual([]);
  });

  test("a foreign subscription made with an old key and no switch here is dropped, not adopted", async () => {
    const b = browser({
      permission: "granted",
      existing: { endpoint: "https://push.example/theirs", key: OTHER_KEY },
    });
    const held = b.first;
    const api = server([device("mine", "https://push.example/my-laptop")]);
    const push = await load();
    await act(() => push.syncPush());
    expect(push.state()).toEqual({ kind: "off" });
    expect(held?.unsubscribe).toHaveBeenCalled();
    expect(b.pushManager.subscribe).not.toHaveBeenCalled();
    expect(localStorage.getItem("bwn-push")).toBeNull();
    expect(api.calls.filter((c) => c.method !== "GET")).toEqual([]);
  });

  test("overlapping syncs during a silent re-subscribe end on, with one subscription", async () => {
    localStorage.setItem("bwn-push", "1");
    const b = browser({ permission: "granted", existing: null });
    const devices: Device[] = [];
    let release: () => void = () => {};
    const gate = new Promise<void>((r) => (release = r));
    const api = server(devices, {
      "POST /api/push/subscriptions": async (body) => {
        const { endpoint, deviceName } = body as { endpoint: string; deviceName: string };
        await gate;
        devices.push({ id: "dev-new", endpoint, deviceName, lastNotifiedAt: null });
        return json({ id: "dev-new", endpoint, deviceName, lastNotifiedAt: null }, 201);
      },
    });
    const push = await load();
    await act(async () => {
      const load = push.syncPush();
      await vi.waitFor(() => expect(b.pushManager.subscribe).toHaveBeenCalled());
      const focus = push.syncPush();
      // Let the focus sync read the (still empty) device list before the POST lands.
      await new Promise((r) => setTimeout(r, 20));
      release();
      await Promise.all([load, focus]);
    });
    expect(push.state()).toEqual({ kind: "on", id: "dev-new" });
    expect(b.pushManager.subscribe).toHaveBeenCalledOnce();
    expect(b.held()).not.toBeNull();
    expect(api.calls.filter((c) => c.method === "DELETE")).toEqual([]);
  });

  test("a sign-out during turn-on leaves no switch, no hint and no browser subscription", async () => {
    const b = browser();
    let release: () => void = () => {};
    const gate = new Promise<void>((r) => (release = r));
    server([], {
      "POST /api/push/subscriptions": async (body) => {
        const { endpoint, deviceName } = body as { endpoint: string; deviceName: string };
        await gate;
        return json({ id: "dev-new", endpoint, deviceName, lastNotifiedAt: null }, 201);
      },
    });
    const push = await load();
    await act(async () => {
      const on = push.turnOn();
      await vi.waitFor(() => expect(b.pushManager.subscribe).toHaveBeenCalled());
      await push.resetPush();
      release();
      await on;
    });
    expect(push.state()).toEqual({ kind: "off" });
    expect(localStorage.getItem("bwn-push")).toBeNull();
    expect(readHint("bwn-notify-hint").done).toBeFalsy();
    expect(b.held()).toBeNull();
  });

  test("turning off deletes the device and unsubscribes", async () => {
    localStorage.setItem("bwn-push", "1");
    const b = browser({ permission: "granted", existing: { endpoint: "https://push.example/e" } });
    const held = b.first;
    const api = server([device("dev1", "https://push.example/e")]);
    const push = await load();
    await act(() => push.syncPush());
    expect(push.state()).toEqual({ kind: "on", id: "dev1" });
    await act(() => push.turnOff());
    expect(push.state()).toEqual({ kind: "off" });
    expect(
      api.calls.some((c) => c.method === "DELETE" && c.url === "/api/push/subscriptions/dev1"),
    ).toBe(true);
    expect(held?.unsubscribe).toHaveBeenCalled();
    expect(localStorage.getItem("bwn-push")).toBeNull();
  });

  test("sign-out forgets the switch and unsubscribes the browser", async () => {
    localStorage.setItem("bwn-push", "1");
    const b = browser({ permission: "granted", existing: { endpoint: "https://push.example/e" } });
    const held = b.first;
    const api = server([device("dev1", "https://push.example/e")]);
    const push = await load();
    await act(() => push.syncPush());
    await act(() => push.resetPush());
    expect(push.state()).toEqual({ kind: "off" });
    expect(held?.unsubscribe).toHaveBeenCalled();
    expect(localStorage.getItem("bwn-push")).toBeNull();
    // The server row goes with the session, not by a call from a signed-out client.
    expect(api.calls.filter((c) => c.method === "DELETE")).toEqual([]);
  });

  test.each([
    ["sent", 204, "sent", "on"],
    ["gone", 410, "stopped", "stopped"],
    ["a server error", 502, "error", "on"],
  ] as const)("a test notification: %s", async (_name, status, outcome, kind) => {
    browser({ permission: "granted", existing: { endpoint: "https://push.example/e" } });
    const api = server([device("dev1", "https://push.example/e")], {
      "POST /api/push/test": () =>
        status === 204 ? json(null, 204) : json({ error: { code: "x", message: "x" } }, status),
    });
    const push = await load();
    await act(() => push.syncPush());
    await expect(push.sendTest()).resolves.toBe(outcome);
    expect(push.state().kind).toBe(kind);
    expect(api.calls.find((c) => c.url === "/api/push/test")?.body).toEqual({
      endpoint: "https://push.example/e",
    });
  });

  describe("a test notification that finds the device gone", () => {
    const gone = () => json({ error: { code: "x", message: "x" } }, 410);

    test("a sync already in flight cannot put the stale `on` back over stopped", async () => {
      browser({ permission: "granted", existing: { endpoint: "https://push.example/e" } });
      let release!: () => void;
      const gate = new Promise<void>((r) => (release = r));
      let hold = false;
      const row = device("dev1", "https://push.example/e");
      server([row], {
        "GET /api/push/subscriptions": async () => {
          if (hold) await gate;
          return json({ devices: [row] });
        },
        "POST /api/push/test": gone,
      });
      const push = await load();
      await act(() => push.syncPush());
      hold = true;
      let inflight!: Promise<void>;
      act(() => {
        inflight = push.syncPush();
      });
      await act(() => push.sendTest());
      expect(push.state()).toEqual({ kind: "stopped" });
      release();
      await act(() => inflight);
      expect(push.state()).toEqual({ kind: "stopped" });
    });

    test("turning off and on again while the request was out keeps the new `on`", async () => {
      browser({ permission: "granted", existing: { endpoint: "https://push.example/e" } });
      let release!: () => void;
      const gate = new Promise<void>((r) => (release = r));
      server([device("dev1", "https://push.example/e")], {
        "POST /api/push/test": async () => {
          await gate;
          return gone();
        },
      });
      const push = await load();
      await act(() => push.syncPush());
      let test!: Promise<unknown>;
      act(() => {
        test = push.sendTest();
      });
      await act(() => push.turnOff());
      await act(() => push.turnOn());
      expect(push.state()).toEqual({ kind: "on", id: "dev-new" });
      release();
      await act(() => test);
      expect(push.state()).toEqual({ kind: "on", id: "dev-new" });
    });

    test("the next focus sync leaves stopped in place instead of clearing it", async () => {
      browser({ permission: "granted", existing: { endpoint: "https://push.example/e" } });
      const devices = [device("dev1", "https://push.example/e")];
      server(devices, { "POST /api/push/test": gone });
      const push = await load();
      await act(() => push.syncPush());
      devices.length = 0;
      await act(() => push.sendTest());
      await act(() => push.syncPush());
      expect(push.state()).toEqual({ kind: "stopped" });
    });
  });
});

describe("useSyncSettled", () => {
  async function loadSettled() {
    vi.resetModules();
    const mod = await import("./push-state");
    const hook = renderHook(() => mod.useSyncSettled());
    return { ...mod, settled: () => hook.result.current };
  }

  test("false until the first sync has read the browser and the server", async () => {
    browser({ permission: "granted", existing: { endpoint: "https://push.example/e" } });
    server([device("dev1", "https://push.example/e")]);
    const push = await loadSettled();
    expect(push.settled()).toBe(false);
    await act(() => push.syncPush());
    expect(push.settled()).toBe(true);
  });

  test("true at once where this browser can't take push", async () => {
    browser({ hasPush: false });
    const push = await loadSettled();
    expect(push.settled()).toBe(true);
  });

  test("a first sync that fails still settles", async () => {
    browser({ permission: "granted" });
    server([], { "GET /api/push/key": () => json({ error: "boom" }, 500) });
    const push = await loadSettled();
    await act(() => push.syncPush());
    expect(push.settled()).toBe(true);
  });

  test("a reset waits for the next sync, even if one was still in flight", async () => {
    browser({ permission: "granted" });
    let release: () => void = () => {};
    const gate = new Promise<void>((r) => (release = r));
    server([], {
      "GET /api/push/subscriptions": async () => {
        await gate;
        return json({ devices: [] });
      },
    });
    const push = await loadSettled();
    await act(async () => {
      const inFlight = push.syncPush();
      await push.resetPush();
      release();
      await inFlight;
    });
    expect(push.settled()).toBe(false);
    await act(() => push.syncPush());
    expect(push.settled()).toBe(true);
  });
});

describe("this browser's own endpoint", () => {
  async function loadEndpoint() {
    vi.resetModules();
    const mod = await import("./push-state");
    const hook = renderHook(() => mod.useThisEndpoint());
    return { ...mod, endpoint: () => hook.result.current };
  }

  test("is known while blocked, and gone after turning off or signing out", async () => {
    browser({ permission: "denied", existing: { endpoint: "https://push.example/e" } });
    server();
    const push = await loadEndpoint();
    await act(() => push.syncPush());
    expect(push.endpoint()).toBe("https://push.example/e");
    await act(() => push.resetPush());
    expect(push.endpoint()).toBeUndefined();
  });

  test("turning on and off invalidate the devices query", async () => {
    browser();
    server();
    vi.resetModules();
    const push = await import("./push-state");
    const { QueryClient } = await import("@tanstack/react-query");
    const qc = new QueryClient();
    const spy = vi.spyOn(qc, "invalidateQueries");
    push.bindPushDevices(qc);
    await act(() => push.turnOn());
    expect(spy).toHaveBeenCalledWith({ queryKey: ["push-devices"] });
    spy.mockClear();
    await act(() => push.turnOff());
    expect(spy).toHaveBeenCalledWith({ queryKey: ["push-devices"] });
  });
});

describe("the devices list around a change", () => {
  const KEY_ = ["push-devices"];
  async function bound() {
    vi.resetModules();
    const push = await import("./push-state");
    const { QueryClient } = await import("@tanstack/react-query");
    const qc = new QueryClient();
    push.bindPushDevices(qc);
    return { push, qc };
  }

  test("turning off takes this device's row out of the cached list at once", async () => {
    localStorage.setItem("bwn-push", "1");
    browser({ permission: "granted", existing: { endpoint: "https://push.example/e" } });
    const list = [
      device("dev1", "https://push.example/e"),
      device("dev2", "https://push.example/o"),
    ];
    server(list);
    const { push, qc } = await bound();
    await act(() => push.syncPush());
    qc.setQueryData(KEY_, { devices: list });
    await act(() => push.turnOff());
    expect((qc.getQueryData(KEY_) as { devices: Device[] }).devices.map((d) => d.id)).toEqual([
      "dev2",
    ]);
  });

  test("sign-out drops the cached devices so the next user never sees them", async () => {
    browser({ permission: "granted" });
    server();
    const { push, qc } = await bound();
    qc.setQueryData(KEY_, { devices: [device("dev1", "https://push.example/e")] });
    await act(() => push.resetPush());
    expect(qc.getQueryData(KEY_)).toBeUndefined();
  });

  test("a re-subscribe overtaken by turning off leaves no subscription and no server row", async () => {
    localStorage.setItem("bwn-push", "1");
    const b = browser({
      permission: "granted",
      existing: { endpoint: "https://push.example/e", key: OTHER_KEY },
    });
    let release: () => void = () => {};
    const gate = new Promise<void>((r) => (release = r));
    const api = server([device("dev1", "https://push.example/e")], {
      "POST /api/push/subscriptions": async (body) => {
        const { endpoint, deviceName } = body as { endpoint: string; deviceName: string };
        await gate;
        return json({ id: "dev-new", endpoint, deviceName, lastNotifiedAt: null }, 201);
      },
      "DELETE /api/push/subscriptions/dev1": () => json(null, 204),
      "DELETE /api/push/subscriptions/dev-new": () => json(null, 204),
    });
    const { push } = await bound();
    await act(async () => {
      const sync = push.syncPush();
      await vi.waitFor(() => expect(b.pushManager.subscribe).toHaveBeenCalled());
      await push.turnOff();
      release();
      await sync;
    });
    expect(b.held()).toBeNull();
    expect(
      api.calls.some((c) => c.method === "DELETE" && c.url === "/api/push/subscriptions/dev-new"),
    ).toBe(true);
  });
});

describe("resetPushWithin", () => {
  afterEach(() => vi.useRealTimers());

  async function load(ready: Promise<unknown>) {
    const unsubscribe = vi.fn(async () => true);
    vi.stubGlobal("navigator", {
      userAgent: ANDROID,
      maxTouchPoints: 0,
      standalone: true,
      serviceWorker: {
        ready: ready.then(() => ({
          pushManager: { getSubscription: async () => ({ unsubscribe }) },
        })),
      },
    });
    vi.resetModules();
    return { push: await import("./push-state"), unsubscribe };
  }

  test("returns at the limit when the service worker never becomes ready, and leaves no timer behind", async () => {
    vi.useFakeTimers();
    const { push } = await load(new Promise(() => {}));
    let done = false;
    void push.resetPushWithin(2000).then(() => (done = true));
    await vi.advanceTimersByTimeAsync(1999);
    expect(done).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(done).toBe(true);
    expect(vi.getTimerCount()).toBe(0);
  });

  test("when the reset finishes first it has dropped the subscription and clears the timer", async () => {
    vi.useFakeTimers();
    const { push, unsubscribe } = await load(Promise.resolve());
    await push.resetPushWithin(2000);
    expect(unsubscribe).toHaveBeenCalledTimes(1);
    expect(vi.getTimerCount()).toBe(0);
  });
});
