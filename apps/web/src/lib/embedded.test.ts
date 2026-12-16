import type { ShellDiscovery } from "@brownie/shared";
import { act, renderHook } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import {
  EMBED_STORAGE_KEY,
  embeddedToken,
  postTokenToOpener,
  readEmbedCandidate,
  sessionStorageOrNull,
  setEmbeddedController,
  startEmbedded,
  stripEmbedParams,
  useEmbedded,
  useEmbeddedSend,
  waitForShellState,
} from "./embedded";

const SHELL = "https://web.usebrownie.co";

const discovery: ShellDiscovery = {
  contract: { version: 1, min: 1 },
  server: { version: "0.0.1" },
  origin: "https://mindmount.example",
  team: { name: "mindmount", iconUrl: null, maskableIconUrl: null },
  push: { key: "k" },
  allowed: true,
  apps: { origins: [SHELL] },
};

const shellState = {
  theme: "dark",
  insets: { top: 0, right: 0, bottom: 20, left: 0 },
  visible: true,
  othersUnread: 2,
  notifications: "on",
  installed: true,
  shortcuts: true,
} as const;

interface Posted {
  data: unknown;
  targetOrigin: string;
}

/** A window-like target with a `parent` stub that records what is posted to it. */
function fakeFrame() {
  const posted: Posted[] = [];
  const parent = {
    postMessage: (data: unknown, targetOrigin: string) => posted.push({ data, targetOrigin }),
  };
  const win = Object.assign(new EventTarget(), { parent }) as unknown as Window;
  /** Delivers a message as the browser would, from `source` at `origin`. */
  const receive = (data: unknown, origin = SHELL, source: unknown = parent) => {
    const e = new Event("message");
    Object.defineProperties(e, {
      data: { value: data },
      origin: { value: origin },
      source: { value: source },
    });
    act(() => {
      win.dispatchEvent(e);
    });
  };
  return { win, posted, receive, parent };
}

function memoryStorage(entries: Record<string, string> = {}): Storage {
  const m = new Map(Object.entries(entries));
  return {
    get length() {
      return m.size;
    },
    clear: () => m.clear(),
    getItem: (k) => m.get(k) ?? null,
    key: (i) => [...m.keys()][i] ?? null,
    removeItem: (k) => void m.delete(k),
    setItem: (k, v) => void m.set(k, v),
  };
}

/** Storage under the legacy "block third-party cookies" setting: every access throws. */
function throwingStorage(): Storage {
  const fail = () => {
    throw new DOMException("The operation is insecure.", "SecurityError");
  };
  return {
    get length(): number {
      return fail();
    },
    clear: fail,
    getItem: fail,
    key: fail,
    removeItem: fail,
    setItem: fail,
  };
}

const at = (search: string) => ({ search }) as Location;
const ancestors = (...origins: string[]) => origins as unknown as DOMStringList;
const env = (msg: object, v = 1) => ({ brownie: "shell", v, ...msg });

afterEach(() => {
  setEmbeddedController(null);
  vi.useRealTimers();
  vi.restoreAllMocks();
});

test("not framed → not embedded, nothing posted", () => {
  const storage = memoryStorage();
  expect(readEmbedCandidate(at(`?embed=${SHELL}&v=1`), storage, false)).toBeNull();
  expect(storage.getItem(EMBED_STORAGE_KEY)).toBeNull();
});

test("an embed origin the server doesn't allow → nothing posted, not embedded", () => {
  const { win, posted } = fakeFrame();
  const c = readEmbedCandidate(at("?embed=https://evil.example&v=1"), memoryStorage(), true);
  expect(c).toEqual({ shellOrigin: "https://evil.example", v: 1 });
  expect(startEmbedded(c as NonNullable<typeof c>, discovery, win)).toBeNull();
  expect(posted).toEqual([]);
});

test.each([
  ["a path", `${SHELL}/x`],
  ["a trailing slash", `${SHELL}/`],
  ["credentials", "https://u:p@web.usebrownie.co"],
  ["not a URL", "web.usebrownie.co"],
  ["javascript:", "javascript:alert(1)"],
])("an embed with %s is not a candidate", (_, embed) => {
  const search = `?embed=${encodeURIComponent(embed)}&v=1`;
  expect(readEmbedCandidate(at(search), memoryStorage(), true)).toBeNull();
});

test("a popup whose embed isn't an allowed origin posts nothing", () => {
  const opener = { postMessage: vi.fn() } as unknown as Window;
  const posted = postTokenToOpener(
    "tok",
    { shellOrigin: "https://evil.example", v: 1 },
    discovery,
    opener,
  );
  expect(posted).toBe(false);
  expect(opener.postMessage).not.toHaveBeenCalled();
});

test("a popup with an allowed embed posts signed-in to exactly that origin", () => {
  const opener = { postMessage: vi.fn() } as unknown as Window;
  expect(postTokenToOpener("tok", { shellOrigin: SHELL, v: 1 }, discovery, opener)).toBe(true);
  expect(opener.postMessage).toHaveBeenCalledExactlyOnceWith(
    { brownie: "shell", v: 1, type: "signed-in", token: "tok" },
    SHELL,
  );
});

test("a popup with no opener posts nothing", () => {
  expect(postTokenToOpener("tok", { shellOrigin: SHELL, v: 1 }, discovery, null)).toBe(false);
});

test("an allowed embed origin posts ready to exactly that origin", () => {
  const { win, posted } = fakeFrame();
  const c = readEmbedCandidate(
    at(`?embed=${encodeURIComponent(SHELL)}&v=1`),
    memoryStorage(),
    true,
  );
  expect(startEmbedded(c as NonNullable<typeof c>, discovery, win)).not.toBeNull();
  expect(posted).toEqual([
    {
      data: { brownie: "shell", v: 1, type: "ready", contract: { version: 1, min: 1 } },
      targetOrigin: SHELL,
    },
  ]);
});

test("every send goes to the shell origin in the negotiated envelope", () => {
  const { win, posted } = fakeFrame();
  const controller = startEmbedded({ shellOrigin: SHELL, v: 1 }, discovery, win);
  controller?.send({ type: "route", path: "/inbox" });
  expect(posted.at(-1)).toEqual({
    data: { brownie: "shell", v: 1, type: "route", path: "/inbox" },
    targetOrigin: SHELL,
  });
});

test("storage that throws doesn't break embedded mode", () => {
  const { win, receive } = fakeFrame();
  const c = readEmbedCandidate(at(`?embed=${SHELL}&v=1`), throwingStorage(), true);
  expect(c).toEqual({ shellOrigin: SHELL, v: 1 });
  const controller = startEmbedded(c as NonNullable<typeof c>, discovery, win);
  setEmbeddedController(controller);
  receive(env({ type: "token", token: "shell-tok" }));
  receive(env({ type: "shell-state", ...shellState }));
  expect(controller?.state()).toEqual(shellState);
  expect(embeddedToken()).toBe("shell-tok");
});

test("a window whose sessionStorage can't be read still reads the URL's embed", () => {
  vi.spyOn(window, "sessionStorage", "get").mockImplementation(() => {
    throw new DOMException("The operation is insecure.", "SecurityError");
  });
  expect(readEmbedCandidate(at(`?embed=${SHELL}&v=1`), sessionStorageOrNull(), true)).toEqual({
    shellOrigin: SHELL,
    v: 1,
  });
});

test("framed with no URL params and storage that throws → not a candidate", () => {
  expect(readEmbedCandidate(at(""), throwingStorage(), true)).toBeNull();
});

test("ancestorOrigins that disagree with embed → not embedded", () => {
  const search = `?embed=${SHELL}&v=1`;
  expect(
    readEmbedCandidate(at(search), memoryStorage(), true, ancestors("https://evil.example")),
  ).toBeNull();
  expect(readEmbedCandidate(at(search), memoryStorage(), true, ancestors(SHELL))).toEqual({
    shellOrigin: SHELL,
    v: 1,
  });
});

test.each([0, 2])("a version outside the server's range (v=%i) → not embedded", (v) => {
  const { win, posted } = fakeFrame();
  expect(startEmbedded({ shellOrigin: SHELL, v }, discovery, win)).toBeNull();
  expect(postTokenToOpener("tok", { shellOrigin: SHELL, v }, discovery, win.parent)).toBe(false);
  expect(posted).toEqual([]);
});

test.each(["", "1.5", "x", "-1"])("a malformed version (v=%j) is not a candidate", (v) => {
  expect(readEmbedCandidate(at(`?embed=${SHELL}&v=${v}`), memoryStorage(), true)).toBeNull();
});

test("embedded only after a valid shell-state", () => {
  const { win, receive } = fakeFrame();
  setEmbeddedController(startEmbedded({ shellOrigin: SHELL, v: 1 }, discovery, win));
  const { result } = renderHook(() => ({ state: useEmbedded(), send: useEmbeddedSend() }));
  expect(result.current).toEqual({ state: null, send: null });

  receive(env({ type: "shell-state", ...shellState, theme: "sepia" }));
  receive(env({ type: "shell-state", ...shellState }, 2));
  receive({ type: "shell-state", ...shellState });
  expect(result.current).toEqual({ state: null, send: null });

  receive(env({ type: "shell-state", ...shellState }));
  expect(result.current.state).toEqual(shellState);
  expect(result.current.send).toBeTypeOf("function");
});

test("a shell-state from the right origin but another window is dropped", () => {
  const { win, receive } = fakeFrame();
  const controller = startEmbedded({ shellOrigin: SHELL, v: 1 }, discovery, win);
  const popup = { postMessage: () => {} };
  receive(env({ type: "shell-state", ...shellState }), SHELL, popup);
  receive(env({ type: "token", token: "popup-tok" }), SHELL, popup);
  expect(controller?.state()).toBeNull();
  expect(controller?.token()).toBeNull();
});

test("a shell-state from another origin is dropped", () => {
  const { win, receive } = fakeFrame();
  const controller = startEmbedded({ shellOrigin: SHELL, v: 1 }, discovery, win);
  receive(env({ type: "shell-state", ...shellState }), "https://evil.example");
  receive(env({ type: "token", token: "evil-tok" }), "https://evil.example");
  expect(controller?.state()).toBeNull();
  expect(controller?.token()).toBeNull();
});

test("a navigate from the shell reaches its handler, and nothing after unsubscribing", () => {
  const { win, receive } = fakeFrame();
  const controller = startEmbedded({ shellOrigin: SHELL, v: 1 }, discovery, win);
  const paths: string[] = [];
  const off = controller?.on("navigate", (m) => paths.push(m.path));
  receive(env({ type: "navigate", path: "/tasks/T-1" }));
  receive(env({ type: "navigate", path: "//evil.example" }));
  off?.();
  receive(env({ type: "navigate", path: "/inbox" }));
  expect(paths).toEqual(["/tasks/T-1"]);
});

test("after a reload the stored candidate is used", () => {
  const storage = memoryStorage();
  const first = readEmbedCandidate(at(`?embed=${SHELL}&v=1`), storage, true);
  expect(readEmbedCandidate(at(""), storage, true)).toEqual(first);
});

test("a tampered stored candidate is not used", () => {
  const storage = memoryStorage({
    [EMBED_STORAGE_KEY]: JSON.stringify({ shellOrigin: `${SHELL}/x`, v: 1 }),
  });
  expect(readEmbedCandidate(at(""), storage, true)).toBeNull();
});

test("waiting for the first shell-state gives up after the timeout", async () => {
  vi.useFakeTimers();
  const { win } = fakeFrame();
  const controller = startEmbedded({ shellOrigin: SHELL, v: 1 }, discovery, win);
  const waited = waitForShellState(controller as NonNullable<typeof controller>, 3000);
  await vi.advanceTimersByTimeAsync(3000);
  await expect(waited).resolves.toBeNull();
});

test("waiting for the first shell-state resolves with it", async () => {
  const { win, receive } = fakeFrame();
  const controller = startEmbedded({ shellOrigin: SHELL, v: 1 }, discovery, win);
  const waited = waitForShellState(controller as NonNullable<typeof controller>, 3000);
  receive(env({ type: "shell-state", ...shellState }));
  await expect(waited).resolves.toEqual(shellState);
});

test.each([
  ["/inbox?embed=https%3A%2F%2Fweb.usebrownie.co&v=1", "/inbox"],
  ["/inbox?a=b%20c&embed=x&v=1&z=1#h", "/inbox?a=b%20c&z=1#h"],
  ["/tasks/T-1#c", "/tasks/T-1#c"],
  ["/?v=1", "/"],
])("stripEmbedParams(%j) is %j", (input, expected) => {
  expect(stripEmbedParams(input)).toBe(expected);
});
