import { afterEach, expect, test, vi } from "vitest";
import { z } from "zod";
import { discovery, env, fakeFrame, SHELL, shellState } from "@/test/fake-shell";
import { apiFetch } from "./api-fetch";
import { authClient } from "./auth-client";
import { bearerFetch, FRAME_TOKEN_STORAGE_KEY, frameToken, setFrameToken } from "./auth-transport";
import {
  bootEmbedded,
  reportSessionCheck,
  reportSignedOut,
  setEmbeddedController,
  startEmbedded,
} from "./embedded";

afterEach(() => {
  setEmbeddedController(null);
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

/** The network: records each request's `authorization` header and credentials mode. */
function network() {
  const inner = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) => new Response("{}"));
  vi.stubGlobal("fetch", inner);
  const auths = () =>
    inner.mock.calls.map(([, init]) => new Headers(init?.headers).get("authorization"));
  const credentials = () => inner.mock.calls.map(([, init]) => init?.credentials);
  return { inner, auths, credentials };
}

/** Every localStorage access throws, as in a frame under the legacy third-party-cookie block. */
function blockStorage() {
  vi.spyOn(window, "localStorage", "get").mockImplementation(() => {
    throw new DOMException("The operation is insecure.", "SecurityError");
  });
}

const anything = z.unknown();

/** One API call and one auth-client call, as the app makes them. */
async function apiAndAuthCalls() {
  await apiFetch("/api/agents", { schema: anything });
  await authClient.getSession();
}

/** An embedded frame holding the shell's `token` (null: the shell sent none). */
function embedded(token: string | null) {
  const frame = fakeFrame(`?embed=${encodeURIComponent(SHELL)}&v=1`);
  const controller = startEmbedded({ shellOrigin: SHELL, v: 1 }, discovery, frame.win);
  if (!controller) throw new Error("not embedded");
  if (token !== null) frame.receive(env({ type: "token", token }));
  frame.receive(env({ type: "shell-state", ...shellState }));
  setEmbeddedController(controller);
}

test.each([
  "/api/me",
  `${window.location.origin}/api/me`,
  new URL("/api/me", window.location.href),
])(
  "an embedded frame with a token sends it as the bearer to its own server (%s)",
  async (input) => {
    const { auths } = network();
    embedded("shell-tok");
    await bearerFetch(input);
    expect(auths()).toEqual(["Bearer shell-tok"]);
  },
);

test.each([
  "https://elsewhere.example/api/me",
  "//elsewhere.example/api/me",
  new Request("https://elsewhere.example/api/me"),
])("the frame's token is never sent to another origin (%s)", async (input) => {
  const { auths } = network();
  embedded("shell-tok");
  await bearerFetch(input);
  expect(auths()).toEqual([null]);
});

test("not embedded, a request carries no bearer", async () => {
  const { auths } = network();
  await bearerFetch("/api/me");
  expect(auths()).toEqual([null]);
});

test("embedded without a token, a request carries no bearer", async () => {
  const { auths } = network();
  embedded(null);
  await bearerFetch("/api/me");
  expect(auths()).toEqual([null]);
});

test("an Authorization the caller set is kept", async () => {
  const { auths } = network();
  embedded("shell-tok");
  await bearerFetch("/api/me", { headers: { authorization: "Bearer own" } });
  expect(auths()).toEqual(["Bearer own"]);
});

test("the request's own options and headers go through with the bearer, but never its cookie", async () => {
  const { inner } = network();
  embedded("shell-tok");
  await bearerFetch("/api/x", {
    method: "POST",
    body: "{}",
    credentials: "include",
    headers: { "content-type": "application/json" },
  });
  const init = inner.mock.calls[0]?.[1];
  expect(init).toMatchObject({ method: "POST", body: "{}", credentials: "omit" });
  expect(new Headers(init?.headers).get("content-type")).toBe("application/json");
});

test("embedded, API calls carry the bearer and omit credentials", async () => {
  const { auths, credentials } = network();
  embedded("shell-tok");
  await apiAndAuthCalls();
  expect(auths()).toEqual(["Bearer shell-tok", "Bearer shell-tok"]);
  expect(credentials()).toEqual(["omit", "omit"]);
});

test("in its own tab, API calls carry no bearer and send the same-origin cookie", async () => {
  const { auths, credentials } = network();
  setFrameToken("cached-tok"); // a token cached by an earlier embedded load is not this tab's
  await apiAndAuthCalls();
  expect(auths()).toEqual([null, null]);
  expect(credentials()).toEqual(["same-origin", "same-origin"]);
});

test("a candidate the shell hasn't answered yet still sends the cookie, and no bearer", async () => {
  const { auths, credentials } = network();
  const frame = fakeFrame(`?embed=${encodeURIComponent(SHELL)}&v=1`);
  setEmbeddedController(startEmbedded({ shellOrigin: SHELL, v: 1 }, discovery, frame.win));
  frame.receive(env({ type: "token", token: "shell-tok" }));
  await apiFetch("/api/agents", { schema: anything });
  expect(auths()).toEqual([null]);
  expect(credentials()).toEqual(["same-origin"]);
});

test("the shell's token is mirrored to localStorage, and a later load uses the cache until the shell's arrives", async () => {
  const { auths } = network();
  embedded("shell-tok");
  expect(localStorage.getItem(FRAME_TOKEN_STORAGE_KEY)).toBe("shell-tok");
  await vi.resetModules();
  const fresh = await import("./auth-transport");
  fresh.setFrameEmbedded(true);
  expect(fresh.frameToken()).toBe("shell-tok");
  await fresh.bearerFetch("/api/me");
  expect(auths()).toEqual(["Bearer shell-tok"]);
});

test("with storage that throws, the shell's token still authenticates the frame's calls", async () => {
  blockStorage();
  const { auths, credentials } = network();
  embedded("shell-tok");
  await apiAndAuthCalls();
  expect(auths()).toEqual(["Bearer shell-tok", "Bearer shell-tok"]);
  expect(credentials()).toEqual(["omit", "omit"]);
  expect(() => setFrameToken(null)).not.toThrow();
  expect(frameToken()).toBeNull();
});

test("a sign-out drops the token from memory and the cache", async () => {
  const { auths } = network();
  embedded("shell-tok");
  reportSignedOut();
  expect(frameToken()).toBeNull();
  expect(localStorage.getItem(FRAME_TOKEN_STORAGE_KEY)).toBeNull();
  await bearerFetch("/api/me");
  expect(auths()).toEqual([null]);
});

test("a session check the server refused drops the token from memory and the cache", () => {
  embedded("expired-tok");
  reportSessionCheck(false);
  expect(frameToken()).toBeNull();
  expect(localStorage.getItem(FRAME_TOKEN_STORAGE_KEY)).toBeNull();
});

test("the auth client's requests carry the frame's token", async () => {
  const { auths } = network();
  embedded("shell-tok");
  await authClient.signOut();
  expect(auths()).toEqual(["Bearer shell-tok"]);
});

test("booting embedded mode leaves the page's fetch alone: a raw request carries no bearer", async () => {
  const { inner, auths } = network();
  const frame = fakeFrame(`?embed=${encodeURIComponent(SHELL)}&v=1`);
  const booted = bootEmbedded(async () => discovery, frame.win);
  await vi.waitFor(() => expect(frame.posted).toHaveLength(1));
  frame.receive(env({ type: "token", token: "shell-tok" }));
  frame.receive(env({ type: "shell-state", ...shellState }));
  await booted;
  expect(globalThis.fetch).toBe(inner);
  await fetch("/api/agents");
  expect(auths()).toEqual([null]);
});
