// Test fakes for push (not shipped): a browser's service worker registrations and push managers, and the
// workspaces' servers. Every step is logged in order, so a test can check what went first.
import { vi } from "vitest";

const ORIGIN = window.location.origin;

const hostOfScope = (scope: string) => /\/w\/([^/]+)\/$/.exec(new URL(scope).pathname)?.[1] ?? "";

export type FakeSub = {
  endpoint: string;
  key: Uint8Array;
  unsubscribe: ReturnType<typeof vi.fn>;
  toJSON(): { endpoint: string; keys: { p256dh: string; auth: string } };
};

/** A browser: service worker registrations with push managers, the permission, and a log of what happened in order. */
export function fakeBrowser() {
  const log: string[] = [];
  const state = {
    permission: "default" as NotificationPermission,
    onPrompt: "granted" as NotificationPermission,
  };
  const subs = new Map<string, FakeSub>();
  const regs = new Map<string, ServiceWorkerRegistration>();
  const posted: { host: string; message: unknown }[] = [];

  const makeReg = (scope: string) => {
    const host = hostOfScope(scope);
    const pushManager = {
      subscribe: vi.fn(async (opts: PushSubscriptionOptionsInit) => {
        log.push(`subscribe ${host}`);
        if (state.permission === "default") state.permission = state.onPrompt;
        if (state.permission !== "granted")
          throw new DOMException("permission denied", "NotAllowedError");
        const key = new Uint8Array(opts.applicationServerKey as Uint8Array);
        const existing = subs.get(host);
        if (existing) {
          if (existing.key.join() === key.join()) return existing;
          throw new DOMException("another key", "InvalidStateError");
        }
        const endpoint = `https://push.example/${host}`;
        const sub: FakeSub = {
          endpoint,
          key,
          unsubscribe: vi.fn(async () => {
            log.push(`unsubscribe ${host}`);
            subs.delete(host);
            return true;
          }),
          toJSON: () => ({ endpoint, keys: { p256dh: `p-${host}`, auth: `a-${host}` } }),
        };
        subs.set(host, sub);
        return sub;
      }),
      getSubscription: vi.fn(async () => subs.get(host) ?? null),
    };
    return {
      scope,
      active: {
        state: "activated",
        postMessage: (message: unknown) => posted.push({ host, message }),
      },
      installing: null,
      waiting: null,
      pushManager,
      unregister: vi.fn(async () => {
        log.push(`unregister ${host}`);
        regs.delete(scope);
        return true;
      }),
    } as unknown as ServiceWorkerRegistration;
  };

  const container = {
    register: vi.fn(async (_url: string, opts: { scope: string }) => {
      const scope = new URL(opts.scope, ORIGIN).href;
      log.push(`register ${hostOfScope(scope)}`);
      const reg = regs.get(scope) ?? makeReg(scope);
      regs.set(scope, reg);
      return reg;
    }),
    getRegistration: vi.fn(async (url: string) => {
      const href = new URL(url, ORIGIN).href;
      const match = [...regs.keys()]
        .filter((s) => href.startsWith(s))
        .sort((a, b) => b.length - a.length)[0];
      return match ? regs.get(match) : undefined;
    }),
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    startMessages: vi.fn(),
    get ready(): Promise<never> {
      throw new Error("navigator.serviceWorker.ready never resolves outside the scope");
    },
  } as unknown as ServiceWorkerContainer;

  return { log, state, subs, posted, container };
}

export type Call = {
  url: string;
  method: string;
  headers: Record<string, string>;
  body: unknown;
  init: RequestInit;
};

/** Each server: a 201 with an id for a subscription, 204 for the rest; `failing` hosts answer 500. */
export function fakeServers(log: string[], failing: Set<string> = new Set()) {
  const calls: Call[] = [];
  const fetchImpl = vi.fn(async (input: RequestInfo | URL, init: RequestInit = {}) => {
    const url = new URL(String(input));
    const method = init.method ?? "GET";
    const body = typeof init.body === "string" ? JSON.parse(init.body) : undefined;
    calls.push({
      url: url.href,
      method,
      headers: { ...(init.headers as Record<string, string>) },
      body,
      init,
    });
    log.push(`${method} ${url.host}${url.pathname}`);
    if (failing.has(url.host)) return new Response("{}", { status: 500 });
    if (method === "POST" && url.pathname === "/api/push/subscriptions")
      return Response.json(
        {
          id: `sub-${url.host}`,
          endpoint: body.endpoint,
          deviceName: body.deviceName,
          lastNotifiedAt: null,
        },
        { status: 201 },
      );
    return new Response(null, { status: 204 });
  });
  return { calls, fetch: fetchImpl as unknown as typeof fetch };
}

/**
 * Makes `browser` the page's own: `Notification.permission` follows its state, and `navigator.serviceWorker` and
 * `PushManager` exist, so the shell's real code paths (device state, the provider's push) see a push-capable browser.
 * Returns the undo (a test's afterEach calls it).
 */
export function installBrowser(browser: ReturnType<typeof fakeBrowser>): () => void {
  vi.stubGlobal("Notification", {
    get permission() {
      return browser.state.permission;
    },
  });
  vi.stubGlobal("PushManager", class {});
  Object.defineProperty(navigator, "serviceWorker", {
    value: browser.container,
    configurable: true,
  });
  return () => {
    Reflect.deleteProperty(navigator, "serviceWorker");
    vi.unstubAllGlobals();
  };
}
