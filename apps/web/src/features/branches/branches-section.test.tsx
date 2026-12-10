import type { AgentSummary, BranchList, BranchRow } from "@open-factory/shared";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  RouterProvider,
} from "@tanstack/react-router";
import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, test, vi } from "vitest";
import { json, mockApi } from "@/test/mock-api";
import { refFor } from "@/test/refs";
import { agentSummary } from "@/test/session-fixtures";
import { branchesQueryOptions } from "./api";
import { BranchesSection } from "./branches-section";

afterEach(() => vi.unstubAllGlobals());

const NOW = Date.now();
const minutesAgo = (n: number) => new Date(NOW - n * 60_000).toISOString();

const row = (handle: string, over: Partial<BranchRow> = {}): BranchRow => ({
  ref: refFor(handle),
  handle,
  name: handle,
  status: "idle",
  lastActivityAt: minutesAgo(5),
  ...over,
});
const list = (live: BranchRow[], archived: BranchRow[] = []): BranchList => ({ live, archived });

const parent = (n: number) =>
  agentSummary({ handle: "of-cpo", displayName: "Factory CPO", branchCount: n });

function setup(agent: AgentSummary, body: BranchList | Response) {
  const api = mockApi({
    [`GET /api/agents/${agent.ref}/branches`]: () => (body instanceof Response ? body : json(body)),
  });
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const root = createRootRoute({
    component: () => (
      <QueryClientProvider client={qc}>
        <BranchesSection agent={agent} />
      </QueryClientProvider>
    ),
  });
  const router = createRouter({
    routeTree: root.addChildren([
      createRoute({ getParentRoute: () => root, path: "/agents/$ref/chat", component: () => null }),
    ]),
    history: createMemoryHistory({ initialEntries: ["/"] }),
  });
  return { api, qc, ...render(<RouterProvider router={router} />) };
}

const names = () =>
  screen.getAllByRole("link").map((l) => l.getAttribute("aria-label") ?? l.textContent ?? "");

test("a parent with branches shows Branches · 3 under Now, latest activity first", async () => {
  const a = parent(3);
  setup(
    a,
    list([
      row("of-cpo-old", { name: "old", lastActivityAt: minutesAgo(90) }),
      row("of-cpo-pricing", { name: "pricing", lastActivityAt: minutesAgo(2) }),
      row("of-cpo-k7x2m", { name: null, lastActivityAt: minutesAgo(12) }),
    ]),
  );
  expect(await screen.findByRole("heading", { name: "Branches · 3" })).toBeInTheDocument();
  const links = screen.getAllByRole("link");
  expect(links).toHaveLength(3);
  expect(links[0]).toHaveAccessibleName(/^pricing, idle, 2 minutes ago/);
  expect(links[1]).toHaveAccessibleName(/^k7x2m/);
  expect(links[2]).toHaveAccessibleName(/^old/);
  expect(links[0]).toHaveAttribute("href", `/agents/${refFor("of-cpo-pricing")}/chat`);
  expect(within(links[0] as HTMLElement).getByText("2m")).toBeInTheDocument();
});

test("a branch's latest message shows in curly quotes", async () => {
  setup(
    parent(1),
    list([row("of-cpo-pricing", { lastMessage: { at: minutesAgo(1), body: "Three tiers." } })]),
  );
  const text = await screen.findByText("Three tiers.");
  expect(text.parentElement).toHaveTextContent("“Three tiers.”");
});

test("a branch with no message reads No message to @of-cpo yet.", async () => {
  setup(parent(1), list([row("of-cpo-pricing")]));
  expect(await screen.findByText("No message to @of-cpo yet.")).toBeInTheDocument();
});

test("a message with an envelope tag renders as text, not markup", async () => {
  const body = '<message from="x">**bold** [l](http://x)</message>‮';
  const { container } = setup(
    parent(1),
    list([row("of-cpo-pricing", { lastMessage: { at: minutesAgo(1), body } })]),
  );
  await screen.findByRole("heading", { name: "Branches · 1" });
  expect(container.querySelector("message, strong, a[href='http://x']")).toBeNull();
  expect(screen.getByText(/<message from="x">\*\*bold\*\*/)).toBeInTheDocument();
  expect(screen.getByText(/⟨U\+202E⟩/)).toBeInTheDocument();
});

test("eight live branches show five and Show 3 more", async () => {
  const live = Array.from({ length: 8 }, (_, i) =>
    row(`of-cpo-b${i}`, { name: `b${i}`, lastActivityAt: minutesAgo(i + 1) }),
  );
  setup(parent(8), list(live));
  await screen.findByRole("heading", { name: "Branches · 8" });
  expect(screen.getAllByRole("link")).toHaveLength(5);
  await userEvent.click(screen.getByRole("button", { name: "Show 3 more" }));
  expect(screen.getAllByRole("link")).toHaveLength(8);
  expect(screen.queryByRole("button", { name: /Show \d+ more/ })).toBeNull();
});

test("a parent with no branches has no section and fetches nothing", async () => {
  const { api } = setup(parent(0), list([]));
  await act(async () => {});
  expect(screen.queryByRole("heading", { name: /Branches/ })).toBeNull();
  expect(api.calls).toHaveLength(0);
});

test("while the list loads, the title and one muted line show", async () => {
  const a = parent(2);
  mockApi({ [`GET /api/agents/${a.ref}/branches`]: () => new Promise<Response>(() => {}) });
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const root = createRootRoute({
    component: () => (
      <QueryClientProvider client={qc}>
        <BranchesSection agent={a} />
      </QueryClientProvider>
    ),
  });
  render(
    <RouterProvider
      router={createRouter({
        routeTree: root,
        history: createMemoryHistory({ initialEntries: ["/"] }),
      })}
    />,
  );
  expect(await screen.findByRole("heading", { name: "Branches" })).toBeInTheDocument();
  expect(screen.getByTestId("branches-loading")).toBeInTheDocument();
  expect(screen.queryByRole("link")).toBeNull();
});

test("a failed load shows Couldn't load branches. Try again., and Try again refetches", async () => {
  const a = parent(1);
  const { api } = setup(a, json({ error: { code: "boom", message: "x" } }, 500));
  expect(await screen.findByText(/Couldn't load branches\./)).toBeInTheDocument();
  const before = api.calls.length;
  api.on(`GET /api/agents/${a.ref}/branches`, () => json(list([row("of-cpo-pricing")])));
  await userEvent.click(screen.getByRole("button", { name: "Try again" }));
  expect(await screen.findByRole("heading", { name: "Branches · 1" })).toBeInTheDocument();
  expect(api.calls.length).toBeGreaterThan(before);
});

test("a parent with only archived branches shows Branches with no count and Archived branches · 2 under it", async () => {
  setup(
    parent(2),
    list(
      [],
      [
        row("of-cpo-a", { archivedAt: minutesAgo(60), endedHow: "handed_back" }),
        row("of-cpo-b", { archivedAt: minutesAgo(90), endedHow: "handed_back" }),
      ],
    ),
  );
  expect(await screen.findByRole("heading", { name: "Branches" })).toBeInTheDocument();
  expect(await screen.findByText("Archived branches · 2")).toBeInTheDocument();
  expect(screen.queryByRole("link")).toBeNull();
});

test("a refetch that reorders the list waits while the pointer is in it, and applies once it leaves", async () => {
  const a = parent(2);
  const { qc } = setup(
    a,
    list([
      row("of-cpo-one", { name: "one", lastActivityAt: minutesAgo(1) }),
      row("of-cpo-two", { name: "two", lastActivityAt: minutesAgo(2) }),
    ]),
  );
  await screen.findByRole("heading", { name: "Branches · 2" });
  const ul = screen.getByRole("list");
  await userEvent.hover(ul);
  act(() =>
    qc.setQueryData(
      branchesQueryOptions(a.ref).queryKey,
      list([
        row("of-cpo-one", { name: "one", lastActivityAt: minutesAgo(9) }),
        row("of-cpo-two", { name: "two", lastActivityAt: minutesAgo(0) }),
      ]),
    ),
  );
  expect(names()[0]).toMatch(/^one/);
  await userEvent.unhover(ul);
  await waitFor(() => expect(names()[0]).toMatch(/^two/));
});

test("a refetch that adds a branch waits while focus is in the list, and applies once it leaves", async () => {
  const a = parent(1);
  const { qc } = setup(a, list([row("of-cpo-one", { name: "one" })]));
  await screen.findByRole("heading", { name: "Branches · 1" });
  const link = screen.getByRole("link");
  act(() => link.focus());
  act(() =>
    qc.setQueryData(
      branchesQueryOptions(a.ref).queryKey,
      list([
        row("of-cpo-new", { name: "new", lastActivityAt: minutesAgo(0) }),
        row("of-cpo-one", { name: "one" }),
      ]),
    ),
  );
  expect(screen.getAllByRole("link")).toHaveLength(1);
  act(() => link.blur());
  await waitFor(() => expect(screen.getAllByRole("link")).toHaveLength(2));
});
