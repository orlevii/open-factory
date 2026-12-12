import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { createContext, runInContext } from "node:vm";
import { describe, expect, test, vi } from "vitest";

const source = readFileSync(resolve(import.meta.dirname, "../public/sw.js"), "utf8");

type Listener = (event: unknown) => void;

const ORIGIN = "https://f.example";

type FakeNotification = { tag: string; data: unknown; close: () => void };

/** A notification already on screen, as getNotifications returns it. */
function shown(tag: string, data: Record<string, unknown> = {}): FakeNotification {
  return { tag, data, close: vi.fn() };
}

type FakeClient = { url: string; focus: () => Promise<unknown>; postMessage: (m: unknown) => void };

function fakeClient(url: string): FakeClient {
  return { url, focus: vi.fn(async () => {}), postMessage: vi.fn() };
}

/** Loads sw.js into a context whose `self` is a fake worker scope. */
function loadWorker(
  opts: {
    existingCaches?: string[];
    network?: () => Promise<Response>;
    windows?: FakeClient[];
    notifications?: FakeNotification[];
    subscription?: { endpoint: string } | null;
  } = {},
) {
  const listeners = new Map<string, Listener>();
  const stores = new Map<string, Map<string, Response>>();
  for (const name of opts.existingCaches ?? []) stores.set(name, new Map());
  const offlineResponse = () => new Response("offline page", { status: 200 });
  const network = opts.network ?? (() => Promise.reject(new TypeError("Failed to fetch")));

  const caches = {
    open: async (name: string) => {
      const store = stores.get(name) ?? new Map<string, Response>();
      stores.set(name, store);
      return {
        add: async (url: string) => void store.set(url, offlineResponse()),
        match: async (url: string) => store.get(url)?.clone(),
      };
    },
    keys: async () => [...stores.keys()],
    delete: async (name: string) => stores.delete(name),
  };
  const claim = vi.fn(async () => {});
  const skipWaiting = vi.fn(async () => {});
  const showNotification = vi.fn(async (_title: string, _options?: unknown) => {});
  const openWindow = vi.fn(async (_url: string) => null);
  const matchAll = vi.fn(async () => opts.windows ?? []);
  const scope = {
    addEventListener: (type: string, fn: Listener) => listeners.set(type, fn),
    caches,
    clients: { claim, matchAll, openWindow },
    skipWaiting,
    location: { origin: ORIGIN },
    registration: {
      showNotification,
      getNotifications: vi.fn(async () => opts.notifications ?? []),
      pushManager: { getSubscription: vi.fn(async () => opts.subscription ?? null) },
    },
    fetch: vi.fn(network),
  };
  const context = createContext({ self: scope, caches, fetch: scope.fetch, Response });
  runInContext(source, context);

  /** Dispatches a lifecycle event and resolves what the worker passed to waitUntil. */
  async function lifecycle(type: "install" | "activate") {
    let pending: Promise<unknown> = Promise.resolve();
    listeners.get(type)?.({ waitUntil: (p: Promise<unknown>) => (pending = p) });
    await pending;
  }

  /** Dispatches a fetch event; resolves the response given to respondWith, or null if not intercepted. */
  async function navigate(mode: string) {
    const respondWith = vi.fn();
    listeners.get("fetch")?.({ request: { mode, url: "https://f.example/x" }, respondWith });
    if (respondWith.mock.calls.length === 0) return { intercepted: false, response: null };
    return { intercepted: true, response: (await respondWith.mock.calls[0]?.[0]) as Response };
  }

  /** Dispatches a push carrying `data` (a string, or undefined for no payload) and resolves its waitUntil. */
  async function push(data: string | undefined, text?: () => string) {
    let pending: Promise<unknown> = Promise.resolve();
    listeners.get("push")?.({
      data: data === undefined && !text ? null : { json: () => JSON.parse(data ?? ""), text },
      waitUntil: (p: Promise<unknown>) => (pending = p),
    });
    await pending;
  }

  /** Dispatches a message from a page and resolves its waitUntil. */
  async function message(data: unknown) {
    let pending: Promise<unknown> = Promise.resolve();
    listeners.get("message")?.({ data, waitUntil: (p: Promise<unknown>) => (pending = p) });
    await pending;
  }

  /** Dispatches a notification click and resolves its waitUntil. */
  async function click(data: unknown) {
    let pending: Promise<unknown> = Promise.resolve();
    const close = vi.fn();
    listeners.get("notificationclick")?.({
      notification: { data, close },
      waitUntil: (p: Promise<unknown>) => (pending = p),
    });
    await pending;
    return { close };
  }

  return {
    lifecycle,
    navigate,
    push,
    message,
    click,
    stores,
    skipWaiting,
    claim,
    showNotification,
    openWindow,
    fetch: scope.fetch,
  };
}

describe("service worker", () => {
  test("install precaches the offline page and nothing else", async () => {
    const worker = loadWorker();
    await worker.lifecycle("install");
    expect([...worker.stores.keys()]).toEqual(["bwn-offline-v1"]);
    expect([...(worker.stores.get("bwn-offline-v1")?.keys() ?? [])]).toEqual(["/offline.html"]);
    expect(worker.skipWaiting).toHaveBeenCalled();
  });

  test("activate deletes every other cache and claims open windows", async () => {
    const worker = loadWorker({ existingCaches: ["bwn-offline-v1", "old-cache", "workbox-x"] });
    await worker.lifecycle("activate");
    expect([...worker.stores.keys()]).toEqual(["bwn-offline-v1"]);
    expect(worker.claim).toHaveBeenCalled();
  });

  test("a navigation that fails on the network gets the offline page", async () => {
    const worker = loadWorker();
    await worker.lifecycle("install");
    const { response } = await worker.navigate("navigate");
    expect(await response?.text()).toBe("offline page");
  });

  test("a navigation with the offline page missing from the cache still gets a response", async () => {
    const worker = loadWorker();
    expect((await worker.navigate("navigate")).response).toBeInstanceOf(Response);
  });

  test("a proxy failure with the offline page missing passes the proxy's answer through", async () => {
    const worker = loadWorker({
      network: async () => new Response("bad gateway", { status: 502 }),
    });
    const { response } = await worker.navigate("navigate");
    expect(response?.status).toBe(502);
  });

  test.each([502, 503, 504])(
    "a navigation answered %i by a proxy gets the offline page",
    async (status) => {
      const worker = loadWorker({ network: async () => new Response("bad gateway", { status }) });
      await worker.lifecycle("install");
      const { response } = await worker.navigate("navigate");
      expect(await response?.text()).toBe("offline page");
    },
  );

  test.each([200, 404])("a navigation answered %i is passed through untouched", async (status) => {
    const worker = loadWorker({ network: async () => new Response("from server", { status }) });
    await worker.lifecycle("install");
    const { response } = await worker.navigate("navigate");
    expect(response?.status).toBe(status);
    expect(await response?.text()).toBe("from server");
  });

  test.each(["cors", "no-cors", "same-origin"])(
    "non-navigation requests (%s) are never intercepted",
    async (mode) => {
      const worker = loadWorker();
      await worker.lifecycle("install");
      expect((await worker.navigate(mode)).intercepted).toBe(false);
    },
  );

  describe("push", () => {
    const payload = {
      title: "CTO",
      body: "3 new messages",
      tag: "chat:cto:m1",
      key: "chat:cto",
      newestId: "m3",
      url: "/agents/cto/chat?message=m1",
      itemIds: ["i1", "i2"],
    };

    test("a push shows the payload's title, body and tag with the brand icon and badge, and no renotify", async () => {
      const worker = loadWorker();
      await worker.push(JSON.stringify(payload));
      expect(worker.showNotification).toHaveBeenCalledTimes(1);
      const [title, options] = worker.showNotification.mock.calls[0] ?? [];
      expect(title).toBe("CTO");
      expect(options).toEqual({
        body: "3 new messages",
        tag: "chat:cto:m1",
        icon: "/icons/icon-192.png",
        badge: "/icons/badge-96.png",
        data: {
          url: payload.url,
          key: payload.key,
          newestId: "m3",
          itemIds: payload.itemIds,
        },
      });
      for (const absent of ["renotify", "requireInteraction", "actions", "image"])
        expect(Object.keys(options as object)).not.toContain(absent);
    });

    test.each([
      ["isn't JSON", "not json"],
      ["is missing", undefined],
      ["is JSON null", "null"],
    ])("a push whose data %s still shows Open Factory / New activity", async (_, data) => {
      const worker = loadWorker();
      await worker.push(data);
      expect(worker.showNotification).toHaveBeenCalledTimes(1);
      const [title, options] = worker.showNotification.mock.calls[0] ?? [];
      expect(title).toBe("Open Factory");
      expect(options).toMatchObject({ body: "New activity" });
    });

    test("a payload missing fields still shows a notification", async () => {
      const worker = loadWorker();
      await worker.push(JSON.stringify({ title: "CTO" }));
      const [title, options] = worker.showNotification.mock.calls[0] ?? [];
      expect(title).toBe("CTO");
      expect(options).toMatchObject({ body: "New activity", data: { url: "/", itemIds: [] } });
    });

    test.each([
      ["//evil.example/x"],
      ["/\\evil.example"],
      ["/\t/evil.example"],
      ["https://evil.example/"],
    ])("a payload url of %s falls back to the app root", async (url) => {
      const worker = loadWorker();
      await worker.push(JSON.stringify({ ...payload, url }));
      const [, options] = worker.showNotification.mock.calls[0] ?? [];
      expect(options).toMatchObject({ data: { url: "/" } });
    });

    test("a push closes the same burst's notifications with an older tag, and nothing else", async () => {
      const older = shown("chat:cto:m0", { key: "chat:cto" });
      const same = shown("chat:cto:m1", { key: "chat:cto" });
      const other = shown("chat:bob:m9", { key: "chat:bob" });
      const test = shown("test", { key: "test" });
      const worker = loadWorker({ notifications: [older, same, other, test] });
      await worker.push(JSON.stringify(payload));
      expect(worker.showNotification).toHaveBeenCalledTimes(1);
      expect(older.close).toHaveBeenCalled();
      for (const kept of [same, other, test]) expect(kept.close).not.toHaveBeenCalled();
    });

    test("a failing showNotification is retried with the plain fallback", async () => {
      const worker = loadWorker();
      worker.showNotification.mockRejectedValueOnce(new Error("bad options"));
      await worker.push(JSON.stringify(payload));
      expect(worker.showNotification).toHaveBeenCalledTimes(2);
      expect(worker.showNotification.mock.calls[1]?.[0]).toBe("Open Factory");
    });
  });

  describe("dismiss", () => {
    const reported = (fetch: ReturnType<typeof vi.fn>) =>
      fetch.mock.calls.filter(([url]) => url === "/api/push/dismissable");

    test("activating, or the app asking, reports that this worker handles a dismiss, for its subscription", async () => {
      const worker = loadWorker({
        subscription: { endpoint: "https://fcm.googleapis.com/x" },
        network: async () => new Response(null, { status: 204 }),
      });
      await worker.lifecycle("activate");
      await worker.message({ type: "report-dismissable" });
      await worker.message({ type: "something else" });
      const calls = reported(worker.fetch);
      expect(calls).toHaveLength(2);
      expect(calls[0]?.[1]).toMatchObject({
        method: "POST",
        credentials: "same-origin",
        body: JSON.stringify({ endpoint: "https://fcm.googleapis.com/x" }),
      });
    });

    test("with no subscription nothing is reported, and a failed report does not fail activation", async () => {
      const none = loadWorker();
      await none.lifecycle("activate");
      expect(reported(none.fetch)).toEqual([]);
      const failing = loadWorker({ subscription: { endpoint: "https://fcm.googleapis.com/x" } });
      await failing.lifecycle("activate"); // the network rejects
      expect(failing.claim).toHaveBeenCalled();
    });

    const dismiss = (tags: unknown) => JSON.stringify({ type: "dismiss", tags });

    test("a dismiss closes the notifications it names, still showing that newest id, and shows nothing", async () => {
      const named = shown("chat:cto:m1", { key: "chat:cto", newestId: "m3" });
      const newer = shown("task:T-1:i1", { key: "task:T-1", newestId: "i7" }); // grew since: kept
      const legacy = shown("error:ada:i2", { key: "error:ada" }); // shown before newestId existed
      const other = shown("chat:bob:m9", { key: "chat:bob", newestId: "m9" });
      const worker = loadWorker({ notifications: [named, newer, legacy, other] });
      await worker.push(
        dismiss([
          ["chat:cto:m1", "m3"],
          ["task:T-1:i1", "i5"],
          ["error:ada:i2", "i2"],
        ]),
      );
      expect(named.close).toHaveBeenCalled();
      expect(legacy.close).toHaveBeenCalled();
      expect(newer.close).not.toHaveBeenCalled();
      expect(other.close).not.toHaveBeenCalled();
      expect(worker.showNotification).not.toHaveBeenCalled();
    });

    test("a dismiss that matches nothing, or is malformed, shows nothing", async () => {
      const worker = loadWorker({ notifications: [shown("chat:bob:m9", { key: "chat:bob" })] });
      await worker.push(dismiss([["chat:cto:m1", "m3"]]));
      await worker.push(dismiss("nope"));
      await worker.push(dismiss([[1, 2], "x", null]));
      expect(worker.showNotification).not.toHaveBeenCalled();
    });
  });

  describe("notification click", () => {
    const data = { url: "/agents/cto/chat?message=m1", key: "chat:cto", itemIds: ["i1", "i2"] };
    const ok = async () => new Response("{}");

    test("clicking closes the notification, marks its items read, focuses an existing window and routes it", async () => {
      const win = fakeClient(`${ORIGIN}/inbox`);
      const worker = loadWorker({
        network: ok,
        windows: [fakeClient("https://other.example/"), win],
      });
      const { close } = await worker.click(data);
      expect(close).toHaveBeenCalled();
      expect(worker.fetch).toHaveBeenCalledTimes(2);
      for (const id of data.itemIds)
        expect(worker.fetch).toHaveBeenCalledWith(`/api/inbox/${id}/read`, {
          method: "POST",
          credentials: "same-origin",
        });
      expect(win.focus).toHaveBeenCalled();
      expect(win.postMessage).toHaveBeenCalledWith({ type: "open", url: data.url });
      expect(worker.openWindow).not.toHaveBeenCalled();
    });

    test("clicking with no window open opens one at the url", async () => {
      const worker = loadWorker({ network: ok, windows: [] });
      await worker.click(data);
      expect(worker.openWindow).toHaveBeenCalledWith(data.url);
    });

    test("a failed read request does not stop the window from opening", async () => {
      const worker = loadWorker({ windows: [] });
      await worker.click(data);
      expect(worker.openWindow).toHaveBeenCalledWith(data.url);
    });

    test.each([["//evil.example/x"], ["/\\evil.example"], ["/\t/evil.example"]])(
      "a click carrying %s opens the app root instead",
      async (url) => {
        const win = fakeClient(`${ORIGIN}/inbox`);
        const worker = loadWorker({ network: ok, windows: [win] });
        await worker.click({ ...data, url });
        expect(win.postMessage).toHaveBeenCalledWith({ type: "open", url: "/" });
        const none = loadWorker({ network: ok, windows: [] });
        await none.click({ ...data, url });
        expect(none.openWindow).toHaveBeenCalledWith("/");
      },
    );

    test("a click without data opens the app root", async () => {
      const worker = loadWorker({ network: ok, windows: [] });
      await worker.click(undefined);
      expect(worker.openWindow).toHaveBeenCalledWith("/");
      expect(worker.fetch).not.toHaveBeenCalled();
    });
  });
});
