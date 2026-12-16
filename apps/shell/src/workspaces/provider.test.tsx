import { createMemoryHistory, RouterProvider } from "@tanstack/react-router";
import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { use } from "react";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import type { AddResult } from "~/lib/add-checks.ts";
import { openStore, type Workspace } from "~/lib/store.ts";
import { createShellRouter } from "~/router.tsx";
import { WorkspacesContext, type WorkspacesContextValue, WorkspacesProvider } from "./provider.tsx";

const SHELL_ORIGIN = "https://web.usebrownie.co";

function workspace(host: string, order: number, patch: Partial<Workspace> = {}): Workspace {
  return {
    host,
    origin: `https://${host}`,
    name: `Team ${host}`,
    iconUrl: null,
    order,
    muted: false,
    token: null,
    pushSubscriptionId: null,
    contract: { version: 1, min: 1 },
    lastPath: "/",
    lastSeen: "2026-12-16T00:00:00.000Z",
    ...patch,
  };
}

const info = {
  contract: { version: 1, min: 1 },
  server: { version: "1.4.0" },
  origin: "https://a.example",
  team: { name: "Team A", iconUrl: "https://a.example/icon.png", maskableIconUrl: null },
  push: { key: "k" },
  allowed: true,
  apps: { origins: [] },
};
const passed: Extract<AddResult, { ok: true }> = {
  ok: true,
  host: "a.example",
  origin: "https://a.example",
  info,
  v: 1,
};

beforeEach(async () => {
  await new Promise<void>((resolve, reject) => {
    const req = indexedDB.deleteDatabase("brownie-shell");
    req.onsuccess = () => resolve();
    req.onerror = () => reject(req.error);
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
});

type CtxBox = { current: WorkspacesContextValue | null };

/** Hands the test the context value, so it can call the actions as a component would. */
function Capture({ into }: { into: CtxBox }) {
  into.current = use(WorkspacesContext);
  return null;
}

async function setup(url: string, list: Workspace[] = []) {
  const store = await openStore();
  for (const w of list) await store.put(w);
  const history = createMemoryHistory({ initialEntries: [url] });
  const router = createShellRouter(store, { history });
  const ctx: CtxBox = { current: null };
  render(
    <WorkspacesProvider store={store} router={router} initial={list} shellOrigin={SHELL_ORIGIN}>
      <Capture into={ctx} />
      <RouterProvider router={router} />
    </WorkspacesProvider>,
  );
  await act(() => router.load());
  const value = () => {
    if (!ctx.current) throw new Error("no context");
    return ctx.current;
  };
  return { store, history, router, value };
}

describe("adding a workspace", () => {
  test("add persists a record with exactly the spec fields, then opens it in place of the add page", async () => {
    const { store, history, value } = await setup("/add", [workspace("b.example", 4)]);
    const length = history.length;
    await act(() => value().actions.add(passed));
    const saved = await store.get("a.example");
    expect(saved).toEqual({
      host: "a.example",
      origin: "https://a.example",
      name: "Team A",
      iconUrl: "https://a.example/icon.png",
      order: 5,
      muted: false,
      token: null,
      pushSubscriptionId: null,
      contract: { version: 1, min: 1 },
      lastPath: "/",
      lastSeen: expect.any(String),
    });
    expect(Object.keys(saved ?? {}).sort()).toEqual(
      [
        "host",
        "origin",
        "name",
        "iconUrl",
        "order",
        "muted",
        "token",
        "pushSubscriptionId",
        "contract",
        "lastPath",
        "lastSeen",
      ].sort(),
    );
    expect(new Date(saved?.lastSeen ?? "").toISOString()).toBe(saved?.lastSeen);
    expect(history.location.href).toBe("/w/a.example/");
    expect(history.length).toBe(length);
    expect(value().state.workspaces.map((w) => w.host)).toEqual(["b.example", "a.example"]);
    expect(value().state.current).toBe("a.example");
    expect(screen.getByTitle("Team A")).toBeInTheDocument();
  });

  test("a token handed to add is stored with the workspace", async () => {
    const { store, value } = await setup("/");
    await act(() => value().actions.add(passed, "tok"));
    expect((await store.get("a.example"))?.token).toBe("tok");
  });

  test("a passing check on the add page stores the workspace and opens it", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn<typeof fetch>(async () => Response.json(info)),
    );
    const { store, history } = await setup("/add");
    const user = userEvent.setup();
    await user.type(await screen.findByLabelText("Server address"), "a.example");
    await user.click(screen.getByRole("button", { name: "Continue" }));
    await waitFor(() => expect(history.location.href).toBe("/w/a.example/"));
    expect((await store.get("a.example"))?.name).toBe("Team A");
    expect(screen.getByTitle("Team A")).toBeInTheDocument();
  });

  test("a store that refuses the write is the storage failure, and nothing opens", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn<typeof fetch>(async () => Response.json(info)),
    );
    const { store, history } = await setup("/add");
    vi.spyOn(store, "put").mockRejectedValue(new DOMException("full", "QuotaExceededError"));
    const user = userEvent.setup();
    await user.type(await screen.findByLabelText("Server address"), "a.example");
    await user.click(screen.getByRole("button", { name: "Continue" }));
    expect(await screen.findByRole("alert")).toBeInTheDocument();
    expect(history.location.href).toBe("/add");
  });
});

describe("the index", () => {
  test("/ opens the first workspace at its last path, exactly as stored", async () => {
    const { history } = await setup("/", [
      workspace("b.example", 1),
      workspace("a.example", 0, { lastPath: "/s?q=a%20b#h" }),
    ]);
    await waitFor(() => expect(history.location.href).toBe("/w/a.example/s?q=a%20b#h"));
    expect(screen.getByTitle("Team a.example").getAttribute("src")).toBe(
      `https://a.example/s?q=a%20b&embed=${encodeURIComponent(SHELL_ORIGIN)}&v=1#h`,
    );
  });

  test("/ with no workspaces is first run", async () => {
    await setup("/");
    expect(
      await screen.findByRole("heading", { name: "Add your Brownie server" }),
    ).toBeInTheDocument();
  });
});

describe("the other actions", () => {
  test("remove deletes the record and leaves its URL", async () => {
    const { store, history, value } = await setup("/w/a.example/", [
      workspace("a.example", 0),
      workspace("b.example", 1),
    ]);
    await act(() => value().actions.remove("a.example"));
    expect(await store.get("a.example")).toBeUndefined();
    await waitFor(() => expect(history.location.pathname).toBe("/w/b.example/"));
    expect(screen.queryByTitle("Team a.example")).toBeNull();
  });

  test("move swaps the order with the neighbour", async () => {
    const { store, value } = await setup("/w/a.example/", [
      workspace("a.example", 0),
      workspace("b.example", 1),
    ]);
    await act(() => value().actions.move("a.example", 1));
    expect(value().state.workspaces.map((w) => w.host)).toEqual(["b.example", "a.example"]);
    expect((await store.list()).map((w) => w.host)).toEqual(["b.example", "a.example"]);
    // Past either end is nothing.
    await act(() => value().actions.move("a.example", 1));
    expect((await store.list()).map((w) => w.host)).toEqual(["b.example", "a.example"]);
  });

  test("setMuted and signOut are stored", async () => {
    // signOut ends the session on the server too (frames/token-flow.test.tsx); the network is faked here.
    vi.stubGlobal(
      "fetch",
      vi.fn<typeof fetch>(async () => new Response(null)),
    );
    const { store, value } = await setup("/w/a.example/", [
      workspace("a.example", 0, { token: "t" }),
    ]);
    await act(() => value().actions.setMuted("a.example", true));
    await act(() => value().actions.signOut("a.example"));
    expect(await store.get("a.example")).toMatchObject({ muted: true, token: null });
  });

  test("a frame that has just mounted is loading", async () => {
    const { value } = await setup("/w/a.example/", [workspace("a.example", 0)]);
    expect(value().state.status).toEqual({ "a.example": "loading" });
    expect(value().state.live).toEqual(["a.example"]);
  });
});
