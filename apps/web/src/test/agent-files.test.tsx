import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { entry, filesApi, listing, textFile } from "@/test/files-fixtures";
import { json, mockApi } from "@/test/mock-api";
import { stubPageWidth } from "@/test/page-width";
import { refFor } from "@/test/refs";
import { alice, renderApp } from "@/test/render-app";
import { detail } from "@/test/session-fixtures";

vi.mock("@/lib/auth-client", () => ({ authClient: { getSession: vi.fn() } }));
vi.mock("@/lib/ws", () => ({
  connectWs: () => ({ close() {}, status: () => "open", send: () => true }),
}));

const ref = refFor("lead");
const root = listing("", [entry("notes", "folder"), entry("a.txt", "file")]);
const tree = { "": root, notes: listing("notes", []) };

const agentRoutes = (over = {}) => ({
  [`GET /api/agents/${ref}`]: () => json(detail({ handle: "lead", displayName: "Lead", ...over })),
});

beforeEach(() => stubPageWidth(1440));
afterEach(() => vi.unstubAllGlobals());

test("/agents/<ref>/files opens the root's listing", async () => {
  mockApi({ ...agentRoutes(), ...filesApi(tree, {}) });
  renderApp(`/agents/${ref}/files`, alice);
  expect(await screen.findByRole("heading", { level: 1, name: "Files" })).toBeInTheDocument();
  expect(await screen.findAllByText("notes")).not.toHaveLength(0);
  await waitFor(() => expect(document.title).toBe("Files · Lead · Open Factory"));
});

test("a deleted workspace says so, without a tree or Refresh", async () => {
  mockApi({
    ...agentRoutes(),
    [`GET /api/agents/${ref}/files/file?`]: () =>
      json({ error: { code: "workspace_deleted", message: "gone" } }, 404),
  });
  renderApp(`/agents/${ref}/files`, alice);
  expect(await screen.findByText("This workspace was deleted")).toBeInTheDocument();
  expect(await screen.findByRole("link", { name: "Back to Lead" })).toHaveAttribute(
    "href",
    `/agents/${ref}/chat`,
  );
  expect(screen.queryByRole("button", { name: "Refresh" })).toBeNull();
  expect(screen.queryByRole("tree")).toBeNull();
});

test("a path that doesn't exist offers its nearest folder", async () => {
  mockApi({ ...agentRoutes(), ...filesApi(tree, {}) });
  renderApp(`/agents/${ref}/files/notes/gone.md`, alice);
  expect(await screen.findByText("Nothing at this path")).toBeInTheDocument();
  expect(await screen.findByRole("link", { name: "Open notes" })).toHaveAttribute(
    "href",
    `/agents/${ref}/files/notes`,
  );
});

test("a path whose parents are missing too offers the deepest existing folder", async () => {
  mockApi({ ...agentRoutes(), ...filesApi(tree, {}) });
  renderApp(`/agents/${ref}/files/notes/x/gone.md`, alice);
  expect(await screen.findByText("Nothing at this path")).toBeInTheDocument();
  expect(await screen.findByRole("link", { name: "Open notes" })).toHaveAttribute(
    "href",
    `/agents/${ref}/files/notes`,
  );
});

test("a document title names the open file", async () => {
  mockApi({ ...agentRoutes(), ...filesApi(tree, { "todo.md": textFile("todo.md", "hi", "h1") }) });
  renderApp(`/agents/${ref}/files/todo.md`, alice);
  await waitFor(() => expect(document.title).toBe("todo.md · Files · Lead · Open Factory"));
});

test("an unknown agent is not found", async () => {
  mockApi({
    [`GET /api/agents/${refFor("nope")}/files/file?`]: () =>
      json({ error: { code: "agent_not_found", message: "No agent" } }, 404),
  });
  renderApp(`/agents/${refFor("nope")}/files`, alice);
  expect(await screen.findByText("No agent at this link.")).toBeInTheDocument();
});

test("Files opens for a terminated agent and Back goes to its chat", async () => {
  mockApi({
    ...agentRoutes({ status: "terminated", terminatedAt: "2026-11-28T10:00:00.000Z" }),
    ...filesApi(tree, {}),
  });
  renderApp(`/agents/${ref}/files`, alice);
  expect(await screen.findByRole("link", { name: "← @lead" })).toHaveAttribute(
    "href",
    `/agents/${ref}/chat`,
  );
});

test("a page narrower than 46rem shows no tree, a wider one shows it", async () => {
  mockApi({ ...agentRoutes(), ...filesApi(tree, {}) });
  stubPageWidth(700);
  const narrow = renderApp(`/agents/${ref}/files`, alice);
  await screen.findAllByText("notes");
  expect(screen.queryByRole("tree")).toBeNull();
  narrow.unmount();

  stubPageWidth(1440);
  renderApp(`/agents/${ref}/files`, alice);
  expect(await screen.findByRole("tree")).toBeInTheDocument();
});

test("Refresh refetches the open folder", async () => {
  const api = mockApi({ ...agentRoutes(), ...filesApi(tree, {}) });
  renderApp(`/agents/${ref}/files`, alice);
  await screen.findAllByText("notes");
  const listCalls = () =>
    api.calls.filter((c) => c.url.startsWith(`/api/agents/${ref}/files/list?path=`)).length;
  const before = listCalls();
  await userEvent.click(screen.getByRole("button", { name: "Refresh" }));
  await waitFor(() => expect(listCalls()).toBeGreaterThan(before));
});

test("Refresh shows Refreshing… while the refetch is in flight", async () => {
  let release: () => void = () => {};
  const gate = new Promise<void>((r) => {
    release = r;
  });
  const base = filesApi(tree, {});
  let hold = false;
  const listKey = `GET /api/agents/${ref}/files/list?`;
  const fileKey = `GET /api/agents/${ref}/files/file?`;
  const wrap = (h: (typeof base)[string]): (typeof base)[string] =>
    (async (b: never, u: never) => {
      if (hold) await gate;
      return h(b, u);
    }) as never;
  mockApi({
    ...agentRoutes(),
    [listKey]: wrap(base[listKey] as never),
    [fileKey]: wrap(base[fileKey] as never),
  });
  renderApp(`/agents/${ref}/files`, alice);
  await screen.findAllByText("notes");
  hold = true;
  await userEvent.click(screen.getByRole("button", { name: "Refresh" }));
  expect(await screen.findByRole("button", { name: "Refreshing…" })).toBeDisabled();
  release();
  expect(await screen.findByRole("button", { name: "Refresh" })).toBeEnabled();
});
