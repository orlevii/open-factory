import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { createContext, runInContext } from "node:vm";
import { describe, expect, test, vi } from "vitest";

const source = readFileSync(resolve(import.meta.dirname, "../public/sw.js"), "utf8");

type Listener = (event: unknown) => void;

/** Loads sw.js into a context whose `self` is a fake worker scope. */
function loadWorker(opts: { existingCaches?: string[]; network?: () => Promise<Response> } = {}) {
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
  const scope = {
    addEventListener: (type: string, fn: Listener) => listeners.set(type, fn),
    caches,
    clients: { claim },
    skipWaiting,
    registration: {},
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

  return { lifecycle, navigate, stores, skipWaiting, claim };
}

describe("service worker", () => {
  test("install precaches the offline page and nothing else", async () => {
    const worker = loadWorker();
    await worker.lifecycle("install");
    expect([...worker.stores.keys()]).toEqual(["of-offline-v1"]);
    expect([...(worker.stores.get("of-offline-v1")?.keys() ?? [])]).toEqual(["/offline.html"]);
    expect(worker.skipWaiting).toHaveBeenCalled();
  });

  test("activate deletes every other cache and claims open windows", async () => {
    const worker = loadWorker({ existingCaches: ["of-offline-v1", "old-cache", "workbox-x"] });
    await worker.lifecycle("activate");
    expect([...worker.stores.keys()]).toEqual(["of-offline-v1"]);
    expect(worker.claim).toHaveBeenCalled();
  });

  test("a navigation that fails on the network gets the offline page", async () => {
    const worker = loadWorker();
    await worker.lifecycle("install");
    const { response } = await worker.navigate("navigate");
    expect(await response?.text()).toBe("offline page");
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
});
