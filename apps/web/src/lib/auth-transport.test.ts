import { afterEach, expect, test, vi } from "vitest";
import { discovery, env, fakeFrame, SHELL, shellState } from "@/test/fake-shell";
import { authClient } from "./auth-client";
import { bearerFetch } from "./auth-transport";
import { bootEmbedded, setEmbeddedController, startEmbedded } from "./embedded";

afterEach(() => {
  setEmbeddedController(null);
  vi.unstubAllGlobals();
});

/** The network: records each request's `authorization` header. */
function network() {
  const inner = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) => new Response("{}"));
  vi.stubGlobal("fetch", inner);
  const auths = () =>
    inner.mock.calls.map(([, init]) => new Headers(init?.headers).get("authorization"));
  return { inner, auths };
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

test("the request's own options and headers go through with the bearer", async () => {
  const { inner } = network();
  embedded("shell-tok");
  await bearerFetch("/api/x", {
    method: "POST",
    body: "{}",
    credentials: "include",
    headers: { "content-type": "application/json" },
  });
  const init = inner.mock.calls[0]?.[1];
  expect(init).toMatchObject({ method: "POST", body: "{}", credentials: "include" });
  expect(new Headers(init?.headers).get("content-type")).toBe("application/json");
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
