import type { AgentSummary, SessionRow } from "@brownie/shared";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  RouterProvider,
  useNavigate,
} from "@tanstack/react-router";
import { act, cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { SidebarProvider } from "@/components/ui/sidebar";
import { fakeMatchMedia } from "@/test/fake-match-media";
import { json, mockApi } from "@/test/mock-api";
import { refFor } from "@/test/refs";
import { agentSummary } from "@/test/session-fixtures";
import { resetRestoreStates } from "./restore-state";
import { SessionsPage, sessionsSearchSchema } from "./sessions-page";

beforeEach(() => fakeMatchMedia.install(false));
afterEach(() => {
  cleanup();
  resetRestoreStates();
  document.body.style.pointerEvents = "";
  document.body.removeAttribute("data-scroll-locked");
  vi.unstubAllGlobals();
});

const NOW = Date.now();
const minutesAgo = (n: number) => new Date(NOW - n * 60_000).toISOString();
const cpo = agentSummary({
  handle: "of-cpo",
  displayName: "Factory CPO",
  sessions: "offered",
  sessionCount: 3,
});

const row = (handle: string, over: Partial<SessionRow> = {}): SessionRow => ({
  ref: refFor(handle),
  handle,
  name: handle.replace("of-cpo-", ""),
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
const live = (handle: string, over: Partial<SessionRow> = {}) => row(handle, over);
const ended = (handle: string, over: Partial<SessionRow> = {}) =>
  row(handle, { endedAt: minutesAgo(60 * 24 * 3), endedHow: "handed_back", ...over });

/** A server holding two lists; `q` filters by name, and `counts` are the matches. */
function server(init: { live: SessionRow[]; ended: SessionRow[] }) {
  const lists = { live: [...init.live], ended: [...init.ended] };
  const urls: string[] = [];
  const agents = { list: [cpo] };
  const api = mockApi({
    "GET /api/agents?": () => json({ agents: agents.list, more: false, running: { count: 0 } }),
    [`GET /api/agents/${cpo.ref}/sessions?`]: (_b, url) => {
      urls.push(url);
      const u = new URL(url, "http://x").searchParams;
      const q = (u.get("q") ?? "").toLowerCase();
      const match = (r: SessionRow) => !q || (r.name ?? "").toLowerCase().includes(q);
      const mine = lists[u.get("show") === "ended" ? "ended" : "live"].filter(match);
      const limit = Number(u.get("limit"));
      const at = Number(u.get("cursor") ?? 0);
      const page = mine.slice(at, at + limit);
      return json({
        rows: page,
        counts: { live: lists.live.filter(match).length, ended: lists.ended.filter(match).length },
        nextCursor: at + limit < mine.length ? String(at + limit) : null,
      });
    },
  });
  return { api, lists, urls, agents };
}

function setup(path = "/agents/x/sessions") {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  qc.setQueryData(["agents", "exclude"], [cpo]);
  const root = createRootRoute();
  const page = createRoute({
    getParentRoute: () => root,
    path: "/agents/$ref/sessions",
    validateSearch: sessionsSearchSchema,
    component: function Page() {
      const search = page.useSearch();
      const navigate = useNavigate();
      return (
        <SessionsPage
          agentRef={cpo.ref}
          search={search}
          onSearch={(next, { replace }) =>
            void navigate({
              to: "/agents/$ref/sessions",
              params: { ref: cpo.ref },
              search: next,
              replace,
            })
          }
        />
      );
    },
  });
  const chat = createRoute({
    getParentRoute: () => root,
    path: "/agents/$ref/chat",
    component: () => null,
  });
  const router = createRouter({
    routeTree: root.addChildren([page, chat]),
    history: createMemoryHistory({ initialEntries: [path] }),
  });
  render(
    <QueryClientProvider client={qc}>
      <SidebarProvider>
        <RouterProvider router={router} />
      </SidebarProvider>
    </QueryClientProvider>,
  );
  return { qc, router };
}

const items = () => screen.getAllByRole("listitem");
const search = (router: ReturnType<typeof setup>["router"]) => router.state.location.search;

test("Main is pinned first in Live and absent from Ended", async () => {
  server({
    live: [live("of-cpo-pricing", { lastActivityAt: minutesAgo(2) }), live("of-cpo-old")],
    ended: [ended("of-cpo-done")],
  });
  setup();
  expect(await screen.findByText("pricing")).toBeInTheDocument();
  const rows = items();
  expect(within(rows[0] as HTMLElement).getByRole("link", { name: "Main" })).toHaveAttribute(
    "href",
    `/agents/${cpo.ref}/chat`,
  );
  expect(rows[0]).toHaveTextContent("Messages to @of-cpo go here.");
  expect(rows).toHaveLength(3);
  expect(screen.getByRole("radio", { name: /Live · 2/ })).toBeChecked();
  expect(screen.getByRole("radio", { name: /Ended · 1/ })).toBeInTheDocument();

  await userEvent.click(screen.getByRole("radio", { name: /Ended/ }));
  expect(await screen.findByText("done")).toBeInTheDocument();
  expect(screen.queryByRole("link", { name: "Main" })).toBeNull();
});

test("typing filters through the server and the counts show matches", async () => {
  const { urls } = server({
    live: [live("of-cpo-pricing"), live("of-cpo-onboarding")],
    ended: [ended("of-cpo-pricing-old"), ended("of-cpo-other")],
  });
  const { router } = setup();
  await screen.findByText("onboarding");
  await userEvent.type(screen.getByRole("searchbox", { name: "Search sessions" }), "pric");
  await waitFor(() => expect(screen.queryByText("onboarding")).toBeNull());
  expect(urls.some((u) => u.includes("q=pric"))).toBe(true);
  expect(screen.getByRole("radio", { name: /Live · 1/ })).toBeChecked();
  expect(screen.getByRole("radio", { name: /Ended · 1/ })).toBeInTheDocument();
  expect(search(router)).toEqual({ q: "pric" });
  // Esc clears it.
  await userEvent.keyboard("{Escape}");
  expect(await screen.findByText("onboarding")).toBeInTheDocument();
  expect(search(router)).toEqual({});
});

test("no live match but ended ones shows the hint and Show ended", async () => {
  server({
    live: [live("of-cpo-onboarding")],
    ended: [ended("of-cpo-pricing"), ended("of-cpo-pricing2")],
  });
  const { router } = setup("/agents/x/sessions?q=pricing");
  expect(
    await screen.findByText(/No live sessions match “pricing”\. 2 ended do\./),
  ).toBeInTheDocument();
  // Main stays pinned in Live, under the line's rows.
  expect(screen.getByRole("link", { name: "Main" })).toBeInTheDocument();
  await userEvent.click(screen.getByRole("button", { name: "Show ended" }));
  expect(await screen.findAllByText(/^Ended \d+ \w+ · handed back/)).toHaveLength(2);
  expect(search(router)).toEqual({ q: "pricing", show: "ended" });
});

test("Restore on an ended row moves it to Live", async () => {
  const s = server({
    live: [live("of-cpo-a")],
    ended: [ended("of-cpo-pricing", { firstLine: "Grill me" })],
  });
  const target = s.lists.ended[0] as SessionRow;
  s.api.on(`POST /api/agents/${target.ref}/unarchive`, () => {
    s.lists.ended = [];
    s.lists.live.push({ ...target, endedAt: undefined, endedHow: undefined });
    return json({ agent: { ...agentSummary({ handle: "of-cpo-pricing" }), ref: target.ref } });
  });
  setup("/agents/x/sessions?show=ended");
  expect(await screen.findByText(/^Ended \d+ \w+ · handed back · /)).toHaveTextContent(
    "“Grill me”",
  );
  await userEvent.click(screen.getByRole("button", { name: "Restore pricing" }));
  await waitFor(() => expect(screen.queryByText("pricing")).toBeNull());
  expect(await screen.findByText("No ended sessions.")).toBeInTheDocument();
  expect(screen.getByRole("radio", { name: /Live · 2/ })).toBeInTheDocument();
  await userEvent.click(screen.getByRole("radio", { name: /Live/ }));
  expect(await screen.findByText("pricing")).toBeInTheDocument();
});

const wasMain = () =>
  ended("of-cpo-k9d4p", {
    name: null,
    wasMainUntil: "2026-12-14T11:20:00.000Z",
    endedHow: "was_main",
    errorKind: "resume",
    firstLine: "Welcome message",
  });

test("Restore on a Was main row reads Restoring… until it is running or ended again; ended again reads Couldn't resume this conversation.", async () => {
  const s = server({ live: [], ended: [wasMain()] });
  const target = s.lists.ended[0] as SessionRow;
  s.api.on(`POST /api/agents/${target.ref}/unarchive`, () => json({ agent: cpo }));
  const { qc } = setup("/agents/x/sessions?show=ended");
  expect(
    await screen.findByText(/^Was main until 14 Dec, \d\d:\d\d · couldn't be resumed · /),
  ).toHaveTextContent("· “Welcome message”");
  /** A summary frame: the cache and the server's list move together, so a refetch agrees with it. */
  const frame = async (list: AgentSummary[]) => {
    s.agents.list = list;
    // The cache notifies its observers on a timer: wait it out, so two frames are not read as one.
    await act(async () => {
      qc.setQueryData(["agents", "exclude"], list);
      await new Promise((r) => setTimeout(r, 20));
    });
  };
  const resumed = (status: AgentSummary["status"]) => ({
    ...agentSummary({ handle: "of-cpo-k9d4p", status }),
    ref: target.ref,
  });

  // The request is accepted; the resume has not shown yet.
  await userEvent.click(screen.getByRole("button", { name: "Restore k9d4p" }));

  expect(await screen.findByRole("button", { name: "Restoring k9d4p…" })).toHaveTextContent(
    "Restoring…",
  );
  // A frame shows it back, still starting: still Restoring….
  await frame([cpo, resumed("errored")]);
  expect(screen.getByRole("button", { name: "Restoring k9d4p…" })).toBeInTheDocument();
  // Then it is archived again (its resume failed).
  await frame([cpo]);
  expect(await screen.findByText("Couldn't resume this conversation.")).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Restore k9d4p" })).toBeInTheDocument();

  // Again, and this time it runs: the row moves to Live.
  await userEvent.click(screen.getByRole("button", { name: "Restore k9d4p" }));
  await screen.findByRole("button", { name: "Restoring k9d4p…" });
  s.lists.ended = [];
  s.lists.live = [{ ...target, status: "working", endedAt: undefined, endedHow: undefined }];
  await frame([cpo, resumed("working")]);
  await waitFor(() => expect(screen.queryByRole("button", { name: /Restor/ })).toBeNull());
  expect(await screen.findByRole("radio", { name: /Live · 1/ })).toBeInTheDocument();
});

test("Show 50 more loads the next page", async () => {
  const many = Array.from({ length: 51 }, (_, i) =>
    live(`of-cpo-s${String(i).padStart(2, "0")}`, { lastActivityAt: minutesAgo(i + 1) }),
  );
  const { urls } = server({ live: many, ended: [] });
  setup();
  await screen.findByText("s00");
  expect(items()).toHaveLength(51); // Main and 50
  expect(screen.queryByText("s50")).toBeNull();
  await userEvent.click(screen.getByRole("button", { name: "Show 50 more" }));
  expect(await screen.findByText("s50")).toBeInTheDocument();
  expect(urls.at(-1)).toContain("cursor=50");
  expect(items()).toHaveLength(52);
  expect(screen.queryByRole("button", { name: "Show 50 more" })).toBeNull();
});

test("the URL holds q and show", async () => {
  server({
    live: [live("of-cpo-pricing")],
    ended: [ended("of-cpo-pricing-old"), ended("of-cpo-other")],
  });
  const { router } = setup("/agents/x/sessions?q=old&show=ended");
  expect(await screen.findByText("pricing-old")).toBeInTheDocument();
  expect(screen.queryByText("other")).toBeNull();
  expect(screen.getByRole("searchbox", { name: "Search sessions" })).toHaveValue("old");
  expect(screen.getByRole("radio", { name: /Ended · 1/ })).toBeChecked();
  await userEvent.click(screen.getByRole("radio", { name: /Live/ }));
  await waitFor(() => expect(search(router)).toEqual({ q: "old" }));
});
