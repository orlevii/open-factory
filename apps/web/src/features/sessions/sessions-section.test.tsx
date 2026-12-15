import type { AgentSummary, SessionRow } from "@brownie/shared";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  RouterProvider,
} from "@tanstack/react-router";
import { act, cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, test, vi } from "vitest";
import { json, type MockApi, mockApi } from "@/test/mock-api";
import { refFor } from "@/test/refs";
import { agentSummary } from "@/test/session-fixtures";
import { PANEL_SESSIONS, sessionListQueryOptions } from "./api";
import { SessionsSection } from "./sessions-section";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const NOW = Date.now();
const minutesAgo = (n: number) => new Date(NOW - n * 60_000).toISOString();

const row = (handle: string, over: Partial<SessionRow> = {}): SessionRow => ({
  ref: refFor(handle),
  handle,
  name: handle,
  id: handle.slice(handle.lastIndexOf("-") + 1),
  nameRepeats: false,
  status: "idle",
  startedFrom: "main",
  startedBy: null,
  wasMainUntil: null,
  errorKind: null,
  lastActivityAt: minutesAgo(5),
  firstLine: "",
  latestToMain: null,
  ...over,
});
type Lists = { live: SessionRow[]; ended?: SessionRow[] };

/** The list route as the server answers it: `show`, `limit`, and the counts of both segments. */
const answer =
  (lists: Lists) =>
  (_body: unknown, url: string): Response => {
    const u = new URL(url, "http://x").searchParams;
    const ended = lists.ended ?? [];
    const mine = u.get("show") === "ended" ? ended : lists.live;
    return json({
      rows: mine.slice(0, Number(u.get("limit"))),
      counts: { live: lists.live.length, ended: ended.length },
      nextCursor: null,
    });
  };
const onSessions = (api: MockApi, ref: string, h: () => Response | Promise<Response>) =>
  api.on(`GET /api/agents/${ref}/sessions?`, h);

const parent = (n: number) =>
  agentSummary({ handle: "of-cpo", displayName: "Factory CPO", sessionCount: n });

function setup(agent: AgentSummary, body: Lists | Response) {
  const api = mockApi({
    [`GET /api/agents/${agent.ref}/sessions?`]:
      body instanceof Response ? () => body : answer(body),
  });
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const root = createRootRoute({
    component: () => (
      <QueryClientProvider client={qc}>
        <SessionsSection agent={agent} />
      </QueryClientProvider>
    ),
  });
  const router = createRouter({
    routeTree: root.addChildren([
      createRoute({ getParentRoute: () => root, path: "/agents/$ref/chat", component: () => null }),
      createRoute({
        getParentRoute: () => root,
        path: "/agents/$ref/sessions",
        component: () => null,
      }),
    ]),
    history: createMemoryHistory({ initialEntries: ["/"] }),
  });
  return { api, qc, router, ...render(<RouterProvider router={router} />) };
}

const rowLinks = () =>
  screen.getAllByRole("link").filter((l) => l.hasAttribute("data-session-link"));
const names = () => rowLinks().map((l) => l.getAttribute("aria-label") ?? l.textContent ?? "");

test("a parent with sessions shows Sessions · 3 under Now, latest activity first", async () => {
  const a = parent(3);
  setup(a, {
    live: [
      row("of-cpo-old", { name: "old", lastActivityAt: minutesAgo(90) }),
      row("of-cpo-pricing", { name: "pricing", lastActivityAt: minutesAgo(2) }),
      row("of-cpo-k7x2m", { name: null, lastActivityAt: minutesAgo(12) }),
    ],
  });
  expect(await screen.findByRole("heading", { name: "Sessions · 3" })).toBeInTheDocument();
  const links = rowLinks();
  expect(links).toHaveLength(3);
  expect(links[0]).toHaveAccessibleName(/^pricing, idle, 2 minutes ago/);
  expect(links[1]).toHaveAccessibleName(/^k7x2m/);
  expect(links[2]).toHaveAccessibleName(/^old/);
  expect(links[0]).toHaveAttribute("href", `/agents/${refFor("of-cpo-pricing")}/chat`);
  // The time column is the last activity.
  expect(within(links[0] as HTMLElement).getByText("2m")).toBeInTheDocument();
});

test("the panel asks for five live sessions and lists at most five; All sessions counts ended ones", async () => {
  const a = parent(15);
  const live = Array.from({ length: 8 }, (_, i) =>
    row(`of-cpo-b${i}`, { name: `b${i}`, lastActivityAt: minutesAgo(i + 1) }),
  );
  const ended = Array.from({ length: 7 }, (_, i) =>
    row(`of-cpo-e${i}`, { endedAt: minutesAgo(900), endedHow: "handed_back" }),
  );
  const { api } = setup(a, { live, ended });
  await screen.findByRole("heading", { name: "Sessions · 8" });
  expect(rowLinks()).toHaveLength(PANEL_SESSIONS);
  expect(screen.queryByRole("button", { name: /Show \d+ more/ })).toBeNull();
  const all = screen.getByRole("link", { name: "All sessions · 15" });
  expect(all).toHaveAttribute("href", `/agents/${a.ref}/sessions`);
  expect(all).toHaveTextContent("All sessions · 15 →");
  const reads = api.calls.filter((c) => c.url.includes("/sessions?"));
  expect(reads).toHaveLength(1);
  expect(new URL(reads[0]?.url ?? "", "http://x").searchParams.get("show")).toBe("live");
  expect(new URL(reads[0]?.url ?? "", "http://x").searchParams.get("limit")).toBe("5");
});

test("an agent with only ended sessions shows No live sessions. and the link, and no Ended sessions heading", async () => {
  setup(parent(2), {
    live: [],
    ended: [
      row("of-cpo-a", { endedAt: minutesAgo(60), endedHow: "handed_back" }),
      row("of-cpo-b", { endedAt: minutesAgo(90), endedHow: "handed_back" }),
    ],
  });
  expect(await screen.findByRole("heading", { name: "Sessions" })).toBeInTheDocument();
  expect(await screen.findByText("No live sessions.")).toBeInTheDocument();
  expect(screen.getByRole("link", { name: "All sessions · 2" })).toBeInTheDocument();
  expect(screen.queryByText(/Ended sessions/)).toBeNull();
  expect(rowLinks()).toHaveLength(0);
});

test("an idle live session's panel row has no dot; a running one has its own", async () => {
  setup(parent(3), {
    live: [
      row("of-cpo-idle", { name: "idle", status: "idle", lastActivityAt: minutesAgo(3) }),
      row("of-cpo-sleep", { name: "sleep", status: "hibernated", lastActivityAt: minutesAgo(4) }),
      row("of-cpo-busy", { name: "busy", status: "working", lastActivityAt: minutesAgo(1) }),
    ],
  });
  await screen.findByRole("heading", { name: "Sessions · 3" });
  const byName = (n: string) =>
    rowLinks().find((l) => l.getAttribute("aria-label")?.startsWith(`${n},`)) as HTMLElement;
  for (const n of ["idle", "sleep"]) {
    expect(byName(n).querySelector("[data-status-dot]")).toBeNull();
    expect(byName(n).querySelector("[data-status-mark]")).toBeNull();
  }
  expect(byName("busy").querySelector("[data-status-mark='working']")).not.toBeNull();
});

test("a session's latest message shows in curly quotes", async () => {
  setup(parent(1), {
    live: [row("of-cpo-pricing", { latestToMain: { body: "Three tiers.", at: minutesAgo(1) } })],
  });
  const text = await screen.findByText("Three tiers.");
  expect(text.parentElement).toHaveTextContent("“Three tiers.”");
});

test("a session with no message reads No message to @of-cpo yet.", async () => {
  setup(parent(1), { live: [row("of-cpo-pricing")] });
  expect(await screen.findByText("No message to @of-cpo yet.")).toBeInTheDocument();
});

test("a message with an envelope tag renders as text, not markup", async () => {
  const body = '<message from="x">**bold** [l](http://x)</message>‮';
  const { container } = setup(parent(1), {
    live: [row("of-cpo-pricing", { latestToMain: { body, at: minutesAgo(1) } })],
  });
  await screen.findByRole("heading", { name: "Sessions · 1" });
  expect(container.querySelector("message, strong, a[href='http://x']")).toBeNull();
  expect(screen.getByText(/<message from="x">\*\*bold\*\*/)).toBeInTheDocument();
  expect(screen.getByText(/⟨U\+202E⟩/)).toBeInTheDocument();
});

// jsdom has no layout: this pins the classes; the ring needs a visual check.
test("a live row's link is padded past its glyph and time, its ring inset like a row's", async () => {
  setup(parent(1), { live: [row("of-cpo-b0", { name: "b0" })] });
  await screen.findByRole("heading", { name: "Sessions · 1" });
  const link = rowLinks()[0];
  expect(link).toHaveClass("-mx-1.5", "px-1.5", "focus-visible:outline-offset-[-2px]");
  expect(link).not.toHaveClass("outline-none");
});

test("a parent with no sessions has no section and fetches nothing", async () => {
  const { api } = setup(parent(0), { live: [] });
  await act(async () => {});
  expect(screen.queryByRole("heading", { name: /Sessions/ })).toBeNull();
  expect(api.calls.filter((c) => c.url.includes("/sessions"))).toHaveLength(0);
});

test("a Chief of Staff shows no Sessions section and fetches nothing, whatever its count", async () => {
  const a = agentSummary({ handle: "chiefy", chiefOfStaff: true, sessionCount: 1 });
  const { api } = setup(a, { live: [], ended: [row("chiefy-old", { name: "old" })] });
  await act(async () => {});
  expect(screen.queryByRole("heading", { name: /Sessions/ })).toBeNull();
  expect(api.calls.filter((c) => c.url.includes("/sessions"))).toHaveLength(0);
});

test("while the list loads, the title and one muted line show", async () => {
  const a = parent(2);
  mockApi({ [`GET /api/agents/${a.ref}/sessions?`]: () => new Promise<Response>(() => {}) });
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const root = createRootRoute({
    component: () => (
      <QueryClientProvider client={qc}>
        <SessionsSection agent={a} />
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
  expect(await screen.findByRole("heading", { name: "Sessions" })).toBeInTheDocument();
  expect(screen.getByTestId("sessions-loading")).toBeInTheDocument();
  expect(screen.queryByRole("link")).toBeNull();
});

test("a failed load shows Couldn't load sessions. Try again., and Try again refetches", async () => {
  const a = parent(1);
  const { api } = setup(a, json({ error: { code: "boom", message: "x" } }, 500));
  const line = await screen.findByText(/Couldn't load sessions\./);
  expect(line).toHaveTextContent("Couldn't load sessions. Try again.");
  const before = api.calls.length;
  onSessions(api, a.ref, () =>
    answer({ live: [row("of-cpo-pricing")] })(null, `/x?show=live&limit=5`),
  );
  await userEvent.click(screen.getByRole("button", { name: "Try again." }));
  expect(await screen.findByRole("heading", { name: "Sessions · 1" })).toBeInTheDocument();
  expect(api.calls.length).toBeGreaterThan(before);
});

test("a refetch that reorders the list waits while the pointer is in it, and applies once it leaves", async () => {
  const a = parent(2);
  const { qc } = setup(a, {
    live: [
      row("of-cpo-one", { name: "one", lastActivityAt: minutesAgo(1) }),
      row("of-cpo-two", { name: "two", lastActivityAt: minutesAgo(2) }),
    ],
  });
  await screen.findByRole("heading", { name: "Sessions · 2" });
  const ul = screen.getByRole("list");
  await userEvent.hover(ul);
  const key = sessionListQueryOptions(a.ref, { show: "live", limit: PANEL_SESSIONS }).queryKey;
  const page = (rows: SessionRow[]) => ({
    pages: [{ rows, counts: { live: 2, ended: 0 }, nextCursor: null }],
    pageParams: [undefined],
  });
  act(() =>
    qc.setQueryData(
      key,
      page([
        row("of-cpo-one", { name: "one", lastActivityAt: minutesAgo(9) }),
        row("of-cpo-two", { name: "two", lastActivityAt: minutesAgo(0) }),
      ]),
    ),
  );
  expect(names()[0]).toMatch(/^one/);
  await userEvent.unhover(ul);
  await waitFor(() => expect(names()[0]).toMatch(/^two/));
});
