import { beforeEach, describe, expect, test, vi } from "vitest";
import { openStore, type Store, type Workspace } from "~/lib/store.ts";
import { type Call, fakeBrowser, fakeServers } from "./fake-push.ts";
import { createPush, keyBytes, type PushDeps } from "./subscriptions.ts";

/** Each server's own VAPID key (base64url of distinct bytes). */
const KEYS: Record<string, string> = {
  "a.example": "AQID",
  "b.example": "BAUG",
  "c.example": "BwgJ",
};

function workspace(host: string, order: number, patch: Partial<Workspace> = {}): Workspace {
  return {
    host,
    origin: `https://${host}`,
    name: `Team ${host}`,
    iconUrl: null,
    order,
    muted: false,
    token: `tok-${host}`,
    pushSubscriptionId: null,
    contract: { version: 1, min: 1 },
    lastPath: "/",
    lastSeen: "2026-12-16T00:00:00.000Z",
    ...patch,
  };
}

beforeEach(async () => {
  await new Promise<void>((resolve, reject) => {
    const req = indexedDB.deleteDatabase("brownie-shell");
    req.onsuccess = () => resolve();
    req.onerror = () => reject(req.error);
  });
});

async function setup(list: Workspace[], opts: { failing?: string[] } = {}) {
  const store: Store = await openStore();
  for (const w of list) await store.put(w);
  const browser = fakeBrowser();
  const servers = fakeServers(browser.log, new Set(opts.failing ?? []));
  const badge = vi.fn(async () => {});
  const keyOf = vi.fn(async (ws: Workspace) => KEYS[ws.host] ?? null);
  const deps: PushDeps = {
    container: () => browser.container,
    fetch: servers.fetch,
    permission: () => browser.state.permission,
    keyOf,
    patch: async (host, patch) => {
      const w = await store.get(host);
      if (w) await store.put({ ...w, ...patch });
    },
    settings: store,
    deviceName: () => "Mac · Chrome",
    timeZone: () => "Europe/Paris",
    badge,
  };
  const push = createPush(deps);
  /** The record as stored now. */
  const stored = async (host: string) => {
    const w = await store.get(host);
    if (!w) throw new Error(`no ${host}`);
    return w;
  };
  return { store, browser, servers, push, badge, keyOf, stored };
}

const subscriptionPosts = (calls: Call[]) =>
  calls.filter((c) => c.method === "POST" && c.url.endsWith("/api/push/subscriptions"));

describe("turning on", () => {
  test("turning on subscribes the current workspace first", async () => {
    const a = workspace("a.example", 0);
    const b = workspace("b.example", 1);
    const { push, browser } = await setup([a, b]);
    await push.prepare([a, b]);
    browser.log.length = 0;

    const results = await push.turnOn(b, [a]);

    // The prompt comes from the first subscribe, in the tap: nothing (no register, no request) goes before it.
    expect(browser.log[0]).toBe("subscribe b.example");
    expect(browser.log.indexOf("subscribe a.example")).toBeGreaterThan(
      browser.log.indexOf("POST b.example/api/push/subscriptions"),
    );
    expect(results).toEqual({ "b.example": "on", "a.example": "on" });
  });

  test("unprepared, turning on registers the current workspace and then subscribes it", async () => {
    const a = workspace("a.example", 0);
    const { push, browser } = await setup([a]);
    const results = await push.turnOn(a, [], { "a.example": KEYS["a.example"] as string });
    expect(browser.log.slice(0, 2)).toEqual(["register a.example", "subscribe a.example"]);
    expect(results["a.example"]).toBe("on");
  });

  test("turning on stores the subscription id and the device setting, and reports dismissable", async () => {
    const a = workspace("a.example", 0);
    const { push, browser, store, stored } = await setup([a]);
    await push.prepare([a]);
    await push.turnOn(a, []);
    expect((await stored("a.example")).pushSubscriptionId).toBe("sub-a.example");
    expect((await store.app()).notifyDevice).toBe(true);
    expect(browser.posted).toEqual([
      { host: "a.example", message: { type: "report-dismissable" } },
    ]);
  });

  test("a muted workspace is never subscribed", async () => {
    const a = workspace("a.example", 0);
    const b = workspace("b.example", 1, { muted: true });
    const { push, browser, servers, stored } = await setup([a, b]);
    await push.prepare([a, b]);
    const results = await push.turnOn(a, [b]);
    expect(results["b.example"]).toBe("muted");
    expect(browser.log).not.toContain("subscribe b.example");
    expect(browser.subs.has("b.example")).toBe(false);
    expect(servers.calls.some((c) => c.url.startsWith("https://b.example/"))).toBe(false);
    expect((await stored("b.example")).pushSubscriptionId).toBeNull();
  });

  test("a denied prompt subscribes nothing and leaves the device off", async () => {
    const a = workspace("a.example", 0);
    const b = workspace("b.example", 1);
    const { push, browser, servers, store } = await setup([a, b]);
    browser.state.onPrompt = "denied";
    await push.prepare([a, b]);
    const results = await push.turnOn(a, [b]);
    expect(results).toEqual({ "a.example": "denied", "b.example": "denied" });
    // Asked once, by the current workspace's subscribe; the others aren't tried against a denied permission.
    expect(browser.log.filter((l) => l.startsWith("subscribe"))).toEqual(["subscribe a.example"]);
    expect(subscriptionPosts(servers.calls)).toEqual([]);
    expect((await store.app()).notifyDevice).toBe(false);
  });

  test("a server that fails leaves that workspace off and the others on", async () => {
    const a = workspace("a.example", 0);
    const b = workspace("b.example", 1);
    const c = workspace("c.example", 2);
    const { push, browser, stored, store } = await setup([a, b, c], { failing: ["b.example"] });
    await push.prepare([a, b, c]);
    const results = await push.turnOn(a, [b, c]);
    expect(results).toEqual({ "a.example": "on", "b.example": "failed", "c.example": "on" });
    expect((await stored("b.example")).pushSubscriptionId).toBeNull();
    // No browser subscription is left behind for a workspace its server doesn't know: mute = no subscription.
    expect(browser.subs.has("b.example")).toBe(false);
    expect((await stored("c.example")).pushSubscriptionId).toBe("sub-c.example");
    expect((await store.app()).notifyDevice).toBe(true);
  });

  test("a workspace that is signed out is not subscribed", async () => {
    const a = workspace("a.example", 0);
    const b = workspace("b.example", 1, { token: null });
    const { push, browser } = await setup([a, b]);
    await push.prepare([a, b]);
    const results = await push.turnOn(a, [b]);
    expect(results["b.example"]).toBe("signed-out");
    expect(browser.log).not.toContain("subscribe b.example");
  });
});

describe("each workspace's own server", () => {
  test("each workspace subscribes with its own server's key and registers with its own server", async () => {
    const a = workspace("a.example", 0);
    const b = workspace("b.example", 1);
    const { push, browser, servers } = await setup([a, b]);
    await push.prepare([a, b]);
    await push.turnOn(a, [b]);

    expect(browser.subs.get("a.example")?.key).toEqual(keyBytes(KEYS["a.example"] as string));
    expect(browser.subs.get("b.example")?.key).toEqual(keyBytes(KEYS["b.example"] as string));

    const posts = subscriptionPosts(servers.calls);
    expect(posts.map((p) => p.url)).toEqual([
      "https://a.example/api/push/subscriptions",
      "https://b.example/api/push/subscriptions",
    ]);
    const [toA, toB] = posts;
    // A's subscription only to A, with A's bearer; B's only to B.
    expect(toA?.body).toMatchObject({
      endpoint: "https://push.example/a.example",
      keys: { p256dh: "p-a.example" },
    });
    expect(toA?.headers.authorization).toBe("Bearer tok-a.example");
    expect(toB?.body).toMatchObject({ endpoint: "https://push.example/b.example" });
    expect(toB?.headers.authorization).toBe("Bearer tok-b.example");
    expect(toA?.body).toMatchObject({ deviceName: "Mac · Chrome", timeZone: "Europe/Paris" });
    for (const c of servers.calls) {
      expect(c.init).toMatchObject({
        credentials: "omit",
        redirect: "error",
        referrerPolicy: "no-referrer",
        cache: "no-store",
      });
    }
  });

  test("an origin that isn't its host's own gets no bearer and no subscription", async () => {
    const a = workspace("a.example", 0, { origin: "https://evil.example" });
    const { push, servers, browser } = await setup([a]);
    await push.prepare([a]);
    const results = await push.turnOn(a, []);
    expect(results["a.example"]).toBe("failed");
    expect(servers.calls).toEqual([]);
    expect(browser.subs.has("a.example")).toBe(false);
  });

  test("a workspace whose key can't be read is left off", async () => {
    const a = workspace("a.example", 0);
    const d = workspace("d.example", 1); // no key in KEYS: its discovery fails
    const { push, browser } = await setup([a, d]);
    await push.prepare([a, d]);
    const results = await push.turnOn(a, [d]);
    expect(results).toEqual({ "a.example": "on", "d.example": "failed" });
    expect(browser.log).not.toContain("subscribe d.example");
  });
});

describe("mute and unmute", () => {
  async function onWithTwo() {
    const a = workspace("a.example", 0);
    const b = workspace("b.example", 1);
    const t = await setup([a, b]);
    await t.push.prepare([a, b]);
    await t.push.turnOn(a, [b]);
    return t;
  }

  test("muting removes the subscription on the server and in the browser", async () => {
    const { push, browser, servers, stored, badge } = await onWithTwo();
    const sub = browser.subs.get("b.example");
    await push.mute({ ...(await stored("b.example")), muted: true });
    const del = servers.calls.find((c) => c.method === "DELETE");
    expect(del?.url).toBe("https://b.example/api/push/subscriptions/sub-b.example");
    expect(del?.headers.authorization).toBe("Bearer tok-b.example");
    expect(sub?.unsubscribe).toHaveBeenCalled();
    expect(browser.subs.has("b.example")).toBe(false);
    expect((await stored("b.example")).pushSubscriptionId).toBeNull();
    expect(badge).toHaveBeenCalled();
    // A is untouched.
    expect(browser.subs.has("a.example")).toBe(true);
  });

  test("a mute still drops the browser's subscription when the server can't be reached", async () => {
    const a = workspace("a.example", 0);
    const t = await setup([a], { failing: [] });
    await t.push.prepare([a]);
    await t.push.turnOn(a, []);
    (t.servers.fetch as unknown as ReturnType<typeof vi.fn>).mockRejectedValueOnce(
      new TypeError("offline"),
    );
    await t.push.mute({ ...(await t.stored("a.example")), muted: true });
    expect(t.browser.subs.has("a.example")).toBe(false);
    expect((await t.stored("a.example")).pushSubscriptionId).toBeNull();
  });

  test("unmuting subscribes again while the device is on", async () => {
    const { push, browser, stored } = await onWithTwo();
    await push.mute({ ...(await stored("b.example")), muted: true });
    const result = await push.unmute({ ...(await stored("b.example")), muted: false });
    expect(result).toBe("on");
    expect(browser.subs.has("b.example")).toBe(true);
    expect((await stored("b.example")).pushSubscriptionId).toBe("sub-b.example");
  });

  test("unmuting with the device off subscribes nothing", async () => {
    const a = workspace("a.example", 0, { muted: true });
    const { push, browser } = await setup([a]);
    browser.state.permission = "granted";
    expect(await push.unmute({ ...a, muted: false })).toBe("off");
    expect(browser.log).not.toContain("subscribe a.example");
  });
});

describe("the device switch", () => {
  test("device off then on resubscribes every non-muted workspace", async () => {
    const a = workspace("a.example", 0);
    const b = workspace("b.example", 1, { muted: true });
    const c = workspace("c.example", 2);
    const { push, browser, servers, store, stored } = await setup([a, b, c]);
    await push.prepare([a, b, c]);
    await push.turnOn(a, [b, c]);
    expect([...browser.subs.keys()].sort()).toEqual(["a.example", "c.example"]);

    await push.setDevice(false, [
      await stored("a.example"),
      await stored("b.example"),
      await stored("c.example"),
    ]);
    expect(browser.subs.size).toBe(0);
    expect((await store.app()).notifyDevice).toBe(false);
    expect(
      servers.calls
        .filter((c) => c.method === "DELETE")
        .map((c) => c.url)
        .sort(),
    ).toEqual([
      "https://a.example/api/push/subscriptions/sub-a.example",
      "https://c.example/api/push/subscriptions/sub-c.example",
    ]);
    // The mute flags are kept.
    expect((await stored("b.example")).muted).toBe(true);

    browser.log.length = 0;
    const results = await push.setDevice(true, [
      await stored("a.example"),
      await stored("b.example"),
      await stored("c.example"),
    ]);
    expect(results).toEqual({ "a.example": "on", "b.example": "muted", "c.example": "on" });
    expect([...browser.subs.keys()].sort()).toEqual(["a.example", "c.example"]);
    expect(browser.log).not.toContain("subscribe b.example");
    expect((await store.app()).notifyDevice).toBe(true);
  });
});

describe("added and removed workspaces", () => {
  test("a new workspace subscribes silently when notifications are on", async () => {
    const a = workspace("a.example", 0);
    const { push, browser, store, stored } = await setup([a]);
    await push.prepare([a]);
    await push.turnOn(a, []);

    const b = workspace("b.example", 1);
    await store.put(b);
    expect(await push.added(b)).toBe("on");
    expect(browser.subs.get("b.example")?.key).toEqual(keyBytes(KEYS["b.example"] as string));
    expect((await stored("b.example")).pushSubscriptionId).toBe("sub-b.example");
  });

  test("a new workspace is left alone while notifications are off", async () => {
    const a = workspace("a.example", 0);
    const { push, browser, store } = await setup([a]);
    browser.state.permission = "granted";
    await store.setApp({ notifyDevice: false });
    expect(await push.added(a)).toBe("off");
    expect(browser.log).toEqual([]);
  });

  test("a new workspace is left alone when the permission isn't granted", async () => {
    const a = workspace("a.example", 0);
    const { push, browser, store } = await setup([a]);
    await store.setApp({ notifyDevice: true });
    browser.state.permission = "denied";
    expect(await push.added(a)).toBe("denied");
    expect(browser.log).toEqual([]);
  });

  test("removing unsubscribes, deletes the server's row and unregisters the worker", async () => {
    const a = workspace("a.example", 0);
    const { push, browser, servers, stored, badge } = await setup([a]);
    await push.prepare([a]);
    await push.turnOn(a, []);
    const ws = await stored("a.example");
    browser.log.length = 0;
    badge.mockClear();
    await push.remove(ws);
    expect(browser.log).toEqual([
      "DELETE a.example/api/push/subscriptions/sub-a.example",
      "unsubscribe a.example",
      "unregister a.example",
    ]);
    expect(servers.calls.at(-1)?.headers.authorization).toBe("Bearer tok-a.example");
    expect(badge).toHaveBeenCalled();
  });
});

describe("send a test", () => {
  test("sends this browser's endpoint to that workspace's server only", async () => {
    const a = workspace("a.example", 0);
    const b = workspace("b.example", 1);
    const { push, servers, stored } = await setup([a, b]);
    await push.prepare([a, b]);
    await push.turnOn(a, [b]);
    expect(await push.sendTest(await stored("b.example"))).toBe("sent");
    const test = servers.calls.at(-1);
    expect(test?.url).toBe("https://b.example/api/push/test");
    expect(test?.body).toEqual({ endpoint: "https://push.example/b.example" });
  });
});
