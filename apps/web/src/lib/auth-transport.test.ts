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

/**
 * A reload of the frame under SHELL with no `token` from the shell yet: fresh modules (the in-memory token is gone),
 * the same localStorage. Returns the fresh modules and the frame.
 */
async function reloadedUnderShell() {
  vi.resetModules();
  const transport = await import("./auth-transport");
  const fresh = await import("./embedded");
  const frame = fakeFrame(`?embed=${encodeURIComponent(SHELL)}&v=1`);
  const controller = fresh.startEmbedded({ shellOrigin: SHELL, v: 1 }, discovery, frame.win);
  if (!controller) throw new Error("not embedded");
  frame.receive(env({ type: "shell-state", ...shellState }));
  fresh.setEmbeddedController(controller);
  return { transport, fresh, frame };
}

const OTHER_SHELL = "https://other-shell.example";

test("a token cached under this shell is used after a reload", async () => {
  const { auths } = network();
  embedded("shell-tok");
  const { transport, fresh, frame } = await reloadedUnderShell();
  await transport.bearerFetch("/api/me");
  expect(auths()).toEqual(["Bearer shell-tok"]);
  fresh.reportSessionCheck(true);
  expect(frame.posted.at(-1)?.data).toMatchObject({ type: "signed-in", token: "shell-tok" });
  fresh.setEmbeddedController(null);
});

test("a token cached under another shell is not used", async () => {
  const { auths } = network();
  localStorage.setItem(
    FRAME_TOKEN_STORAGE_KEY,
    JSON.stringify({ shellOrigin: OTHER_SHELL, token: "other-shell-tok" }),
  );
  const { transport, fresh, frame } = await reloadedUnderShell();
  await transport.bearerFetch("/api/me");
  expect(auths()).toEqual([null]);
  fresh.reportSessionCheck(true);
  expect(JSON.stringify(frame.posted)).not.toContain("other-shell-tok");
  expect(frame.types().at(-1)).toBe("signed-out");
  expect(localStorage.getItem(FRAME_TOKEN_STORAGE_KEY)).toBeNull();
  fresh.setEmbeddedController(null);
});

test.each([
  ["a bare token (no shell)", "bare-tok"],
  ["not JSON", "{bare-tok"],
  ["no shell origin", JSON.stringify({ token: "bare-tok" })],
  ["a non-string token", JSON.stringify({ shellOrigin: SHELL, token: 7 })],
])("a malformed cached token is ignored and removed (%s)", async (_, raw) => {
  const { auths } = network();
  localStorage.setItem(FRAME_TOKEN_STORAGE_KEY, raw);
  const { transport, fresh } = await reloadedUnderShell();
  await transport.bearerFetch("/api/me");
  expect(auths()).toEqual([null]);
  expect(localStorage.getItem(FRAME_TOKEN_STORAGE_KEY)).toBeNull();
  fresh.setEmbeddedController(null);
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
