import type { Onboarding } from "@open-factory/shared";
import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, expect, test, vi } from "vitest";
import type { Session } from "@/lib/session";
import { credential } from "@/test/agent-screens-fixtures";
import { type Handler, json, type MockApi, mockApi } from "@/test/mock-api";
import { refFor } from "@/test/refs";
import { alice, renderApp } from "@/test/render-app";

const auth = vi.hoisted(() => ({ signOut: vi.fn(async () => ({ data: null, error: null })) }));
vi.mock("@/lib/auth-client", () => ({ authClient: auth }));
const connectWs = vi.hoisted(() =>
  vi.fn(() => ({ close: vi.fn(), status: () => "open", send: () => true })),
);
vi.mock("@/lib/ws", () => ({ connectWs }));

const as = (onboarding: Session["user"]["onboarding"]): Session => ({
  user: { ...alice.user, onboarding },
});
const pending = as("pending");

const preview: Onboarding = {
  chief: { ref: refFor("alice-chief-of-staff") },
  defaultName: "Chief of Staff",
  handle: "alice-chief-of-staff",
  options: {
    harnesses: ["claude"],
    models: [{ id: "opus" }],
    recommendedModel: "opus",
    efforts: [],
    runtime: "docker",
  },
};

/** A request that never answers: the step stays loading. */
const never: Handler = () => new Promise<Response>(() => {});

let api: MockApi;
beforeEach(() => {
  connectWs.mockClear();
  auth.signOut.mockClear();
  api = mockApi({
    "GET /api/credentials": () => json({ credentials: [credential("work")] }),
    "GET /api/claude-sign-in": () => json({ available: true, attempt: null }),
    "GET /api/codex-sign-in": () => json({ available: false, attempt: null }),
    "GET /api/onboarding?": () => json(preview),
  });
});

const heading = (name: string) => screen.findByRole("heading", { level: 1, name });

test("a pending user opening /tasks lands on /onboarding?next=/tasks", async () => {
  const { router } = renderApp("/tasks", pending);
  await waitFor(() => expect(router.state.location.pathname).toBe("/onboarding"));
  expect(router.state.location.search).toEqual({ next: "/tasks" });
  expect(await heading("Connect your AI account")).toBeInTheDocument();
  expect(screen.getByText("Step 1 of 2")).toBeInTheDocument();
  // The shell never mounted behind the gate.
  expect(connectWs).not.toHaveBeenCalled();
});

test("the gate keeps the search of the page the pending user opened", async () => {
  const { router } = renderApp("/agents/abc/chat?tail=1", pending);
  await waitFor(() => expect(router.state.location.pathname).toBe("/onboarding"));
  expect(router.state.location.search).toEqual({ next: "/agents/abc/chat?tail=1" });
});

test.each(["done", "skipped"] as const)("a %s user opening /tasks stays on /tasks", async (o) => {
  const { router } = renderApp("/tasks", as(o));
  await waitFor(() => expect(router.state.status).toBe("idle"));
  expect(router.state.location.pathname).toBe("/tasks");
});

test("a skipped user can open /onboarding and stays on it", async () => {
  const { router } = renderApp("/onboarding?step=2&credential=work", as("skipped"));
  expect(await heading("Meet your Chief of Staff")).toBeInTheDocument();
  expect(router.state.location.pathname).toBe("/onboarding");
});

test("signed out, /onboarding redirects to /sign-in", async () => {
  api.on("GET /api/auth/sign-up-state", () => json({ bootstrap: false, invite: "missing" }));
  const { router } = renderApp("/onboarding", null);
  await waitFor(() => expect(router.state.location.pathname).toBe("/sign-in"));
});

test("a done user opening /onboarding goes to next", async () => {
  const { router } = renderApp(`/onboarding?next=${encodeURIComponent("/tasks?x=1")}`, alice);
  await waitFor(() => expect(router.state.location.pathname).toBe("/tasks"));
  expect(router.state.location.search).toEqual({ x: 1 });
});

test("a done user opening /onboarding with no next goes to /inbox", async () => {
  const { router } = renderApp("/onboarding", alice);
  await waitFor(() => expect(router.state.location.pathname).toBe("/inbox"));
});

test.each([
  "https://evil.example",
  "//evil.example",
  "///evil.example",
  "/\\evil.example",
  "\\\\evil.example",
  "\\/evil.example",
  "/\t/evil.example",
  " //evil.example",
  "javascript:alert(1)",
  "JaVaScRiPt:alert(1)",
  "data:text/html,<script>alert(1)</script>",
  "%2F%2Fevil.example",
  "/%2F%2Fevil.example",
  "/%2Fevil.example",
  "/%5Cevil.example",
  "/%252F%252Fevil.example",
  "evil.example",
  "/onboarding",
  "/onboarding?step=2",
  "123",
  "/.//evil.example",
  "/..//evil.example",
  "/a/..//evil.example",
  "/%2e//evil.example",
  "/.\\/evil.example",
  "/x\\..\\..\\/evil.example",
  "/a/%2e%2e//evil",
  "/.%2f/evil",
  "/%2f%2fevil%",
  "/%5c%5cevil%",
  "/%6fnboarding%",
])("next=%s falls back to /inbox", async (next) => {
  const { router } = renderApp(`/onboarding?next=${encodeURIComponent(next)}`, alice);
  await waitFor(() => expect(router.state.location.pathname).toBe("/inbox"));
  expect(router.state.location.href).toBe("/inbox");
});

test.each([
  ["/tasks?x=1#h", "/tasks?x=1#h"],
  ["/a/../tasks", "/tasks"],
])("a safe next %s is followed as %s", async (next, landed) => {
  const { router } = renderApp(`/onboarding?next=${encodeURIComponent(next)}`, alice);
  await waitFor(() =>
    expect(router.state.location.pathname).toBe(new URL(landed, "http://x").pathname),
  );
  expect(router.state.location.href).toBe(landed);
});

test("extra object and array search keys don't make the cleanup redirect again and again", async () => {
  const extra = encodeURIComponent(JSON.stringify({ a: [1, 2], b: { c: 1 } }));
  const { router } = renderApp(
    `/onboarding?tags=${encodeURIComponent("[1,2]")}&obj=${extra}&next=%2Ftasks`,
    pending,
  );
  let navigations = 0;
  router.subscribe("onResolved", () => {
    navigations += 1;
  });
  expect(await heading("Connect your AI account")).toBeInTheDocument();
  await new Promise((r) => setTimeout(r, 300));
  expect(navigations).toBeLessThanOrEqual(2);
  expect(router.state.location.search).toMatchObject({ next: "/tasks", tags: [1, 2] });
});

test("next=https://evil.example falls back to /inbox", async () => {
  // The pending user's step keeps no hostile `next` either: a later finish can't follow it.
  const { router } = renderApp("/onboarding?next=https://evil.example", pending);
  expect(await heading("Connect your AI account")).toBeInTheDocument();
  expect(router.state.location.search).toEqual({});
});

test.each([
  ["/onboarding", "Connect your AI account", "Step 1 of 2"],
  ["/onboarding?step=2&credential=work", "Meet your Chief of Staff", "Step 2 of 2"],
])("focus is on the heading on arrival (%s)", async (path, name, step) => {
  renderApp(path, pending);
  const h = await heading(name);
  await waitFor(() => expect(h).toHaveFocus());
  expect(screen.getByText(step)).toBeInTheDocument();
  expect(document.title).toBe("Set up · Open Factory");
});

test("moving from step 2 back to step 1 moves focus to the new heading", async () => {
  const { router } = renderApp("/onboarding?step=2&credential=work", pending);
  await waitFor(async () => expect(await heading("Meet your Chief of Staff")).toHaveFocus());
  await userEvent.setup().click(screen.getByRole("link", { name: "Back" }));
  const h = await heading("Connect your AI account");
  await waitFor(() => expect(h).toHaveFocus());
  expect(router.state.location.search).toEqual({ credential: "work" });
});

test("Back from step 2 keeps the credential step 2 used when none was named", async () => {
  api.on("GET /api/credentials", () =>
    json({ credentials: [{ ...credential("old"), rejected: true }, credential("work")] }),
  );
  const { router } = renderApp("/onboarding?step=2&next=%2Ftasks", pending);
  await userEvent.setup().click(await screen.findByRole("link", { name: "Back" }));
  expect(await heading("Connect your AI account")).toBeInTheDocument();
  expect(router.state.location.search).toEqual({ credential: "work", next: "/tasks" });
});

test.each([
  ["GET /api/credentials", "/onboarding", "Continue"],
  ["GET /api/claude-sign-in", "/onboarding", "Continue"],
  ["GET /api/codex-sign-in", "/onboarding", "Continue"],
  ["GET /api/credentials", "/onboarding?step=2&credential=work", "Start"],
  ["GET /api/onboarding?", "/onboarding?step=2&credential=work", "Start"],
])(
  "while queries load, Continue is disabled and no method rows show (%s on %s)",
  async (key, path, primary) => {
    api.on(key, never);
    renderApp(path, pending);
    expect(await screen.findByRole("button", { name: primary })).toBeDisabled();
    expect(screen.getByRole("status", { name: "Loading" })).toBeInTheDocument();
    for (const row of [/Sign in with Claude/, /Sign in with ChatGPT/, /API key/])
      expect(screen.queryByRole("button", { name: row })).not.toBeInTheDocument();
    // The heading and Sign out stay while the step loads.
    expect(screen.getByRole("heading", { level: 1 })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Sign out" })).toBeInTheDocument();
  },
);

test.each([
  ["GET /api/credentials", "/onboarding", "Connect your AI account"],
  ["GET /api/credentials", "/onboarding?step=2&credential=work", "Meet your Chief of Staff"],
  ["GET /api/onboarding?", "/onboarding?step=2&credential=work", "Meet your Chief of Staff"],
])(
  "a failed load shows 'Couldn't load this step.' and Retry (%s on %s)",
  async (key, path, name) => {
    let fail = true;
    const ok = key === "GET /api/credentials" ? { credentials: [credential("work")] } : preview;
    api.on(key, () =>
      fail ? json({ error: { code: "internal", message: "boom" } }, 500) : json(ok),
    );
    renderApp(path, pending);
    expect(await screen.findByText("Couldn't load this step.")).toBeInTheDocument();
    expect(screen.getByRole("heading", { level: 1, name })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Sign out" })).toBeInTheDocument();
    fail = false;
    await userEvent.setup().click(screen.getByRole("button", { name: "Retry" }));
    await waitFor(() =>
      expect(screen.queryByText("Couldn't load this step.")).not.toBeInTheDocument(),
    );
    expect(screen.queryByRole("status", { name: "Loading" })).not.toBeInTheDocument();
  },
);

test.each([
  ["no credential exists", [], "/onboarding?step=2"],
  [
    "the named credential doesn't exist",
    [credential("work")],
    "/onboarding?step=2&credential=gone",
  ],
  [
    "the only credential was rejected",
    [{ ...credential("work"), rejected: true }],
    "/onboarding?step=2",
  ],
])("step 2 when %s goes to step 1, keeping next", async (_, credentials, path) => {
  api.on("GET /api/credentials", () => json({ credentials }));
  const { router } = renderApp(`${path}&next=${encodeURIComponent("/tasks")}`, pending);
  expect(await heading("Connect your AI account")).toBeInTheDocument();
  expect(router.state.location.search).toEqual({ next: "/tasks" });
  expect(api.calls.some((c) => c.url.startsWith("/api/onboarding"))).toBe(false);
});

test("step 2 without a credential previews the first usable one", async () => {
  api.on("GET /api/credentials", () =>
    json({ credentials: [{ ...credential("old"), rejected: true }, credential("work")] }),
  );
  renderApp("/onboarding?step=2", pending);
  expect(await heading("Meet your Chief of Staff")).toBeInTheDocument();
  await waitFor(() =>
    expect(api.calls.map((c) => c.url)).toContain("/api/onboarding?credential=work"),
  );
});

test("Sign out ends the session and goes to /sign-in", async () => {
  api.on("GET /api/auth/sign-up-state", () => json({ bootstrap: false, invite: "missing" }));
  const { router } = renderApp("/onboarding", pending);
  await heading("Connect your AI account");
  api.on("GET /api/me", () => json({ error: { code: "unauthorized", message: "no" } }, 401));
  await userEvent.setup().click(screen.getByRole("button", { name: "Sign out" }));
  await waitFor(() => expect(router.state.location.pathname).toBe("/sign-in"));
  expect(auth.signOut).toHaveBeenCalledOnce();
});
