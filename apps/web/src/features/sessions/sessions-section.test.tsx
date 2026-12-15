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
import { sessionsQueryOptions } from "./api";
import { DeleteConfirmHost } from "./delete-confirm";
import { SessionsSection } from "./sessions-section";

afterEach(() => {
  cleanup();
  // A modal left open by a failed test locks the page for the next one.
  document.body.style.pointerEvents = "";
  document.body.removeAttribute("data-scroll-locked");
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
type SessionList = { live: SessionRow[]; archived: SessionRow[] };
/** The list route: the section reads `show=live` and `show=ended`; a handler answers with both lists at once. */
const paged = (h: () => Response | Promise<Response>) => {
  // The two reads of one refresh (live, ended) share one answer.
  let answer: Promise<Response> | null = null;
  let reads = 0;
  return async (_body: unknown, url: string): Promise<Response> => {
    if (!answer || reads === 2) {
      answer = Promise.resolve(h());
      reads = 0;
    }
    reads++;
    const res = (await answer).clone();
    if (!res.ok) return res;
    const body = (await res.json()) as SessionList;
    return json({
      rows: url.endsWith("show=ended") ? body.archived : body.live,
      counts: { live: body.live.length, ended: body.archived.length },
      nextCursor: null,
    });
  };
};
const onSessions = (api: MockApi, ref: string, h: () => Response | Promise<Response>) =>
  api.on(`GET /api/agents/${ref}/sessions?`, paged(h));
const list = (live: SessionRow[], archived: SessionRow[] = []): SessionList => ({ live, archived });

const parent = (n: number) =>
  agentSummary({ handle: "of-cpo", displayName: "Factory CPO", sessionCount: n });

function setup(agent: AgentSummary, body: SessionList | Response) {
  const api = mockApi({
    [`GET /api/agents/${agent.ref}/sessions?`]: paged(() =>
      body instanceof Response ? body : json(body),
    ),
  });
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const root = createRootRoute({
    component: () => (
      <QueryClientProvider client={qc}>
        <SessionsSection agent={agent} />
        <DeleteConfirmHost />
      </QueryClientProvider>
    ),
  });
  const router = createRouter({
    routeTree: root.addChildren([
      createRoute({ getParentRoute: () => root, path: "/agents/$ref/chat", component: () => null }),
    ]),
    history: createMemoryHistory({ initialEntries: ["/"] }),
  });
  return { api, qc, router, ...render(<RouterProvider router={router} />) };
}

const names = () =>
  screen.getAllByRole("link").map((l) => l.getAttribute("aria-label") ?? l.textContent ?? "");

test("a parent with sessions shows Sessions · 3 under Now, latest activity first", async () => {
  const a = parent(3);
  setup(
    a,
    list([
      row("of-cpo-old", { name: "old", lastActivityAt: minutesAgo(90) }),
      row("of-cpo-pricing", { name: "pricing", lastActivityAt: minutesAgo(2) }),
      row("of-cpo-k7x2m", { name: null, lastActivityAt: minutesAgo(12) }),
    ]),
  );
  expect(await screen.findByRole("heading", { name: "Sessions · 3" })).toBeInTheDocument();
  const links = screen.getAllByRole("link");
  expect(links).toHaveLength(3);
  expect(links[0]).toHaveAccessibleName(/^pricing, idle, 2 minutes ago/);
  expect(links[1]).toHaveAccessibleName(/^k7x2m/);
  expect(links[2]).toHaveAccessibleName(/^old/);
  expect(links[0]).toHaveAttribute("href", `/agents/${refFor("of-cpo-pricing")}/chat`);
  expect(within(links[0] as HTMLElement).getByText("2m")).toBeInTheDocument();
});

test("a session's latest message shows in curly quotes", async () => {
  setup(
    parent(1),
    list([row("of-cpo-pricing", { latestToMain: { body: "Three tiers.", at: minutesAgo(1) } })]),
  );
  const text = await screen.findByText("Three tiers.");
  expect(text.parentElement).toHaveTextContent("“Three tiers.”");
});

test("a session with no message reads No message to @of-cpo yet.", async () => {
  setup(parent(1), list([row("of-cpo-pricing")]));
  expect(await screen.findByText("No message to @of-cpo yet.")).toBeInTheDocument();
});

test("a message with an envelope tag renders as text, not markup", async () => {
  const body = '<message from="x">**bold** [l](http://x)</message>‮';
  const { container } = setup(
    parent(1),
    list([row("of-cpo-pricing", { latestToMain: { body, at: minutesAgo(1) } })]),
  );
  await screen.findByRole("heading", { name: "Sessions · 1" });
  expect(container.querySelector("message, strong, a[href='http://x']")).toBeNull();
  expect(screen.getByText(/<message from="x">\*\*bold\*\*/)).toBeInTheDocument();
  expect(screen.getByText(/⟨U\+202E⟩/)).toBeInTheDocument();
});

test("eight live sessions show five and Show 3 more", async () => {
  const live = Array.from({ length: 8 }, (_, i) =>
    row(`of-cpo-b${i}`, { name: `b${i}`, lastActivityAt: minutesAgo(i + 1) }),
  );
  setup(parent(8), list(live));
  await screen.findByRole("heading", { name: "Sessions · 8" });
  expect(screen.getAllByRole("link")).toHaveLength(5);
  await userEvent.click(screen.getByRole("button", { name: "Show 3 more" }));
  expect(screen.getAllByRole("link")).toHaveLength(8);
  expect(screen.queryByRole("button", { name: /Show \d+ more/ })).toBeNull();
});

// jsdom has no layout: these pin the classes; the ring and the label's x need a visual check.
test("a live row's link is padded past its glyph and time, its ring inset like a row's; Show N more sits on the names", async () => {
  const live = Array.from({ length: 6 }, (_, i) => row(`of-cpo-b${i}`, { name: `b${i}` }));
  setup(parent(6), list(live));
  await screen.findByRole("heading", { name: "Sessions · 6" });
  const link = screen.getAllByRole("link")[0];
  expect(link).toHaveClass("-mx-1.5", "px-1.5", "focus-visible:outline-offset-[-2px]");
  expect(link).not.toHaveClass("outline-none");
  // The names start after the 12px glyph and its 6px gap: 18px, less the button's own 11px of padding and border.
  expect(screen.getByRole("button", { name: "Show 1 more" })).toHaveClass("ml-[0.4375rem]");
  expect(screen.getByRole("button", { name: "Show 1 more" })).not.toHaveClass("-ml-[0.6875rem]");
});

test("a parent with no sessions has no section and fetches nothing", async () => {
  const { api } = setup(parent(0), list([]));
  await act(async () => {});
  expect(screen.queryByRole("heading", { name: /Sessions/ })).toBeNull();
  expect(api.calls.filter((c) => c.url.includes("/sessions"))).toHaveLength(0);
});

test("a Chief of Staff shows no Sessions section and fetches nothing, whatever its count", async () => {
  const a = agentSummary({ handle: "chiefy", chiefOfStaff: true, sessionCount: 1 });
  const { api } = setup(a, list([], [row("chiefy-old", { name: "old" })]));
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
  onSessions(api, a.ref, () => json(list([row("of-cpo-pricing")])));
  await userEvent.click(screen.getByRole("button", { name: "Try again." }));
  expect(await screen.findByRole("heading", { name: "Sessions · 1" })).toBeInTheDocument();
  expect(api.calls.length).toBeGreaterThan(before);
});

test("while Try again refetches, it stays, held and busy, and keeps focus; a second press sends nothing", async () => {
  const a = parent(1);
  const { api } = setup(a, json({ error: { code: "boom", message: "x" } }, 500));
  const retry = await screen.findByRole("button", { name: "Try again." });
  let finish: (r: Response) => void = () => {};
  onSessions(api, a.ref, () => new Promise<Response>((r) => (finish = r)));
  await userEvent.click(retry);
  const held = screen.getByRole("button", { name: "Try again." });
  expect(held).toHaveAttribute("aria-disabled", "true");
  expect(held).toHaveAttribute("aria-busy", "true");
  expect(held).toHaveFocus();
  const before = api.calls.length;
  await userEvent.click(held);
  expect(api.calls).toHaveLength(before);
  await act(async () => finish(json(list([row("of-cpo-pricing")]))));
  expect(await screen.findByRole("heading", { name: "Sessions · 1" })).toBeInTheDocument();
});

test("a parent with only archived sessions shows Sessions with no count and Ended sessions · 2 under it", async () => {
  setup(
    parent(2),
    list(
      [],
      [
        row("of-cpo-a", { endedAt: minutesAgo(60), endedHow: "handed_back" }),
        row("of-cpo-b", { endedAt: minutesAgo(90), endedHow: "handed_back" }),
      ],
    ),
  );
  expect(await screen.findByRole("heading", { name: "Sessions" })).toBeInTheDocument();
  expect(await screen.findByText("Ended sessions · 2")).toBeInTheDocument();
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
  await screen.findByRole("heading", { name: "Sessions · 2" });
  const ul = screen.getByRole("list");
  await userEvent.hover(ul);
  act(() =>
    qc.setQueryData(
      sessionsQueryOptions(a.ref).queryKey,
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

test("a refetch that adds a session waits while focus is in the list, and applies once it leaves", async () => {
  const a = parent(1);
  const { qc } = setup(a, list([row("of-cpo-one", { name: "one" })]));
  await screen.findByRole("heading", { name: "Sessions · 1" });
  const link = screen.getByRole("link");
  act(() => link.focus());
  act(() =>
    qc.setQueryData(
      sessionsQueryOptions(a.ref).queryKey,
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

// ---- Archived sessions (Task 2) ----

const ENDED = "2025-12-03T12:00:00";
const archivedRow = (handle: string, over: Partial<SessionRow> = {}): SessionRow =>
  row(handle, { endedAt: ENDED, endedHow: "handed_back", ...over });
const archivedList = (n: number) =>
  Array.from({ length: n }, (_, i) =>
    archivedRow(`of-cpo-a${i}`, {
      name: `a${i}`,
      endedAt: `2025-12-03T12:${String(59 - i).padStart(2, "0")}:00`,
    }),
  );

test("Ended sessions · 12 starts collapsed and remembers being opened for this parent only", async () => {
  localStorage.clear();
  const a = parent(12);
  const first = setup(a, list([], archivedList(12)));
  const toggle = await screen.findByRole("button", { name: "Ended sessions · 12" });
  expect(toggle).toHaveAttribute("aria-expanded", "false");
  expect(screen.queryByRole("link")).toBeNull();
  await userEvent.click(toggle);
  expect(toggle).toHaveAttribute("aria-expanded", "true");
  expect(localStorage.getItem(`bwn.sessions.ended.v1:${a.ref}`)).toBe("1");
  first.unmount();
  setup(a, list([], archivedList(12)));
  expect(await screen.findByRole("button", { name: "Ended sessions · 12" })).toHaveAttribute(
    "aria-expanded",
    "true",
  );
  cleanup();
  const other = agentSummary({ handle: "of-cto", sessionCount: 12 });
  setup(other, list([], archivedList(12)));
  expect(await screen.findByRole("button", { name: "Ended sessions · 12" })).toHaveAttribute(
    "aria-expanded",
    "false",
  );
});

test("the chevron turns over 150ms on a click and not from the keyboard", async () => {
  localStorage.clear();
  setup(parent(2), list([], archivedList(2)));
  const toggle = await screen.findByRole("button", { name: "Ended sessions · 2" });
  const chevron = () => toggle.querySelector("svg") as SVGElement;
  toggle.focus();
  await userEvent.keyboard("{Enter}");
  expect(toggle).toHaveAttribute("aria-expanded", "true");
  expect(chevron().getAttribute("class")).not.toMatch(/transition/);
  await userEvent.keyboard("{Enter}");
  expect(chevron().getAttribute("class")).not.toMatch(/transition/);
  await userEvent.click(toggle);
  expect(chevron().getAttribute("class")).toMatch(/duration-150/);
  expect(chevron().getAttribute("class")).toMatch(/ease-\(--ease-out\)/);
});

test("an archived row reads Ended 3 Dec · handed back with Restore", async () => {
  localStorage.clear();
  setup(parent(1), list([], [archivedRow("of-cpo-pricing", { name: "pricing" })]));
  await userEvent.click(await screen.findByRole("button", { name: "Ended sessions · 1" }));
  expect(screen.getByText("pricing")).toBeInTheDocument();
  expect(screen.getByText("Ended 3 Dec · handed back")).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Restore pricing" })).toBeInTheDocument();
});

test("an archived row's name link wraps its name only, padded so its inset ring clears the text", async () => {
  localStorage.clear();
  setup(parent(1), list([], [archivedRow("of-cpo-pricing", { name: "pricing" })]));
  await userEvent.click(await screen.findByRole("button", { name: "Ended sessions · 1" }));
  const link = screen.getByRole("link", { name: "pricing" });
  expect(link).not.toHaveClass("flex-1");
  expect(link).toHaveClass("-mx-1.5", "px-1.5", "focus-visible:outline-offset-[-2px]");
  expect(link).not.toHaveClass("outline-none");
  // Restore keeps the row's end without the name stretching to push it there.
  expect(screen.getByRole("button", { name: "Restore pricing" })).toHaveClass("ml-auto");
});

test("the short reason of each way a session ended", async () => {
  localStorage.clear();
  setup(
    parent(3),
    list(
      [],
      [
        archivedRow("of-cpo-h", { endedHow: "human", endedByName: "Or" }),
        archivedRow("of-cpo-p", { endedHow: "parent" }),
        archivedRow("of-cpo-i", { endedHow: "idle" }),
      ],
    ),
  );
  await userEvent.click(await screen.findByRole("button", { name: "Ended sessions · 3" }));
  expect(screen.getByText("Ended 3 Dec · ended by Or")).toBeInTheDocument();
  expect(screen.getByText("Ended 3 Dec · ended by @of-cpo")).toBeInTheDocument();
  expect(screen.getByText("Ended 3 Dec · ended after 24 hours idle")).toBeInTheDocument();
});

test("a row with no word of how it ended reads just Ended 3 Dec, claiming no idle end", async () => {
  localStorage.clear();
  setup(parent(1), list([], [archivedRow("of-cpo-pricing", { endedHow: undefined })]));
  await userEvent.click(await screen.findByRole("button", { name: "Ended sessions · 1" }));
  expect(screen.getByText("Ended 3 Dec")).toBeInTheDocument();
});

test("a session archived with its parent reads Ended 3 Dec · ended with @of-cpo", async () => {
  localStorage.clear();
  setup(parent(1), list([], [archivedRow("of-cpo-pricing", { endedHow: "with_parent" })]));
  await userEvent.click(await screen.findByRole("button", { name: "Ended sessions · 1" }));
  expect(screen.getByText("Ended 3 Dec · ended with @of-cpo")).toBeInTheDocument();
});

test("Restore shows Restoring…, then the session moves to the live list", async () => {
  localStorage.clear();
  const a = parent(1);
  const b = archivedRow("of-cpo-pricing", { name: "pricing" });
  const { api } = setup(a, list([], [b]));
  let finish: (r: Response) => void = () => {};
  api.on(`POST /api/agents/${b.ref}/unarchive`, () => new Promise<Response>((r) => (finish = r)));
  await userEvent.click(await screen.findByRole("button", { name: "Ended sessions · 1" }));
  await userEvent.click(screen.getByRole("button", { name: "Restore pricing" }));
  expect(await screen.findByRole("button", { name: "Restoring pricing…" })).toHaveAttribute(
    "aria-disabled",
    "true",
  );
  onSessions(api, a.ref, () => json(list([{ ...b, endedAt: undefined, endedHow: undefined }], [])));
  await act(async () => finish(json({ agent: agentSummary({ handle: b.handle }) })));
  expect(await screen.findByRole("heading", { name: "Sessions · 1" })).toBeInTheDocument();
  expect(screen.getAllByRole("link")).toHaveLength(1);
  expect(screen.queryByText(/Ended 3 Dec/)).toBeNull();
});

test("a pressed Restore moves its row at once, even with focus in the list", async () => {
  localStorage.clear();
  const a = parent(2);
  const live = row("of-cpo-one", { name: "one" });
  const b = archivedRow("of-cpo-pricing", { name: "pricing" });
  const other = archivedRow("of-cpo-other", { name: "other", endedAt: "2025-12-02T12:00:00" });
  const { api } = setup(a, list([live], [b, other]));
  api.on(`POST /api/agents/${b.ref}/unarchive`, () => json({ agent: agentSummary() }));
  await userEvent.click(await screen.findByRole("button", { name: "Ended sessions · 2" }));
  const restore = screen.getByRole("button", { name: "Restore pricing" });
  // The press puts focus in the archived list; the next read moves the session to the live one.
  onSessions(api, a.ref, () =>
    json(list([live, { ...b, endedAt: undefined, endedHow: undefined }], [other])),
  );
  await userEvent.click(restore);
  await waitFor(() =>
    expect(screen.getByRole("heading", { name: "Sessions · 2" })).toBeInTheDocument(),
  );
  expect(screen.getByRole("link", { name: /^pricing/ })).toBeInTheDocument();
  expect(screen.queryByText(/^Ended 3 Dec/)).toBeNull();
  expect(screen.getByText("Ended 2 Dec · handed back")).toBeInTheDocument();
});

test("a failed restore shows Couldn't restore. Try again. in the row", async () => {
  localStorage.clear();
  const b = archivedRow("of-cpo-pricing", { name: "pricing" });
  const { api } = setup(parent(1), list([], [b]));
  api.on(`POST /api/agents/${b.ref}/unarchive`, () =>
    json({ error: { code: "parent_archived", message: "no" }, parentRef: "x" }, 409),
  );
  await userEvent.click(await screen.findByRole("button", { name: "Ended sessions · 1" }));
  await userEvent.click(screen.getByRole("button", { name: "Restore pricing" }));
  expect(await screen.findByText("Couldn't restore. Try again.")).toBeInTheDocument();
  expect(screen.getByText("pricing")).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Restore pricing" })).not.toHaveAttribute(
    "aria-disabled",
    "true",
  );
});

test("on an archived parent's page, Restore is disabled with Restore @of-cpo first. and a click sends nothing", async () => {
  localStorage.clear();
  const a = agentSummary({
    handle: "of-cpo",
    displayName: "Factory CPO",
    sessionCount: 1,
    archivedAt: ENDED,
  });
  const b = archivedRow("of-cpo-pricing", { name: "pricing", endedHow: "with_parent" });
  const { api } = setup(a, list([], [b]));
  await userEvent.click(await screen.findByRole("button", { name: "Ended sessions · 1" }));
  const restore = screen.getByRole("button", { name: "Restore pricing" });
  expect(restore).toHaveAttribute("aria-disabled", "true");
  const reason = screen.getByText("Restore @of-cpo first.");
  expect(restore).toHaveAttribute("aria-describedby", reason.id);
  const before = api.calls.length;
  await userEvent.click(restore);
  expect(api.calls).toHaveLength(before);
});

const restores = () => screen.getAllByRole("button", { name: /^Restore / });

test("forty archived show ten at a time: Show 10 more adds ten", async () => {
  localStorage.clear();
  setup(parent(40), list([], archivedList(40)));
  await userEvent.click(await screen.findByRole("button", { name: "Ended sessions · 40" }));
  expect(restores()).toHaveLength(10);
  await userEvent.click(screen.getByRole("button", { name: "Show 10 more" }));
  expect(restores()).toHaveLength(20);
});

test("fifteen archived show ten and Show 5 more, then all fifteen", async () => {
  localStorage.clear();
  setup(parent(15), list([], archivedList(15)));
  await userEvent.click(await screen.findByRole("button", { name: "Ended sessions · 15" }));
  expect(restores()).toHaveLength(10);
  await userEvent.click(screen.getByRole("button", { name: "Show 5 more" }));
  expect(restores()).toHaveLength(15);
  expect(screen.queryByRole("button", { name: /^Show \d+ more$/ })).toBeNull();
});

test("twenty-five archived show ten and Show 10 more, then Show 5 more", async () => {
  localStorage.clear();
  setup(parent(25), list([], archivedList(25)));
  await userEvent.click(await screen.findByRole("button", { name: "Ended sessions · 25" }));
  expect(restores()).toHaveLength(10);
  await userEvent.click(screen.getByRole("button", { name: "Show 10 more" }));
  expect(restores()).toHaveLength(20);
  await userEvent.click(screen.getByRole("button", { name: "Show 5 more" }));
  expect(restores()).toHaveLength(25);
});

test("newest ended first; fifteen show ten, then the last five", async () => {
  localStorage.clear();
  setup(parent(15), list([], archivedList(15).toReversed()));
  await userEvent.click(await screen.findByRole("button", { name: "Ended sessions · 15" }));
  expect(restores()).toHaveLength(10);
  expect(screen.getByText("a0")).toBeInTheDocument();
  expect(screen.queryByText("a10")).toBeNull();
  await userEvent.click(screen.getByRole("button", { name: "Show 5 more" }));
  expect(restores()).toHaveLength(15);
});

// ---- Fix wave 1 ----

/** Presses a button from the keyboard, so the pointer never enters the section (it would hold it too). */
async function pressByKeyboard(name: string) {
  const button = await screen.findByRole("button", { name });
  act(() => button.focus());
  await userEvent.keyboard("{Enter}");
}
const openByKeyboard = pressByKeyboard;

const SESSION_MENU = "Actions for Factory CPO · pricing";
const menuItems = () => screen.getAllByRole("menuitem").map((i) => i.textContent);

test("on an archived parent's page, an archived row's menu shows Restore disabled with Restore @of-cpo first., and a click sends nothing", async () => {
  localStorage.clear();
  const a = agentSummary({
    handle: "of-cpo",
    displayName: "Factory CPO",
    sessionCount: 1,
    archivedAt: ENDED,
  });
  const { api } = setup(
    a,
    list([], [archivedRow("of-cpo-pricing", { name: "pricing", endedHow: "with_parent" })]),
  );
  await userEvent.click(await screen.findByRole("button", { name: "Ended sessions · 1" }));
  await userEvent.click(screen.getByRole("button", { name: SESSION_MENU }));
  await screen.findByRole("menu");
  expect(menuItems()).toContain("Delete session…");
  const item = screen.getByRole("menuitem", { name: /^Restore/ });
  expect(item).toHaveAttribute("aria-disabled", "true");
  expect(item).toHaveTextContent("Restore @of-cpo first.");
  const before = api.calls.length;
  await userEvent.click(item);
  expect(api.calls).toHaveLength(before);
});

test("on a live parent's page, an archived row's menu offers Restore", async () => {
  localStorage.clear();
  setup(parent(1), list([], [archivedRow("of-cpo-pricing", { name: "pricing" })]));
  await userEvent.click(await screen.findByRole("button", { name: "Ended sessions · 1" }));
  await userEvent.click(screen.getByRole("button", { name: SESSION_MENU }));
  await screen.findByRole("menu");
  expect(menuItems()).toContain("Restore");
});

test("after a Restore, focus goes to the restored session's live row, and once it leaves a later read applies", async () => {
  localStorage.clear();
  const a = parent(2);
  const b = archivedRow("of-cpo-pricing", { name: "pricing" });
  const other = archivedRow("of-cpo-other", { name: "other", endedAt: "2025-12-02T12:00:00" });
  const { api, qc } = setup(a, list([], [b, other]));
  api.on(`POST /api/agents/${b.ref}/unarchive`, () => json({ agent: agentSummary() }));
  await openByKeyboard("Ended sessions · 2");
  onSessions(api, a.ref, () =>
    json(list([{ ...b, endedAt: undefined, endedHow: undefined }], [other])),
  );
  await pressByKeyboard("Restore pricing");
  const restored = await screen.findByRole("link", { name: /^pricing,/ });
  await waitFor(() => expect(restored).toHaveFocus());
  act(() => restored.blur());
  act(() =>
    qc.setQueryData(
      sessionsQueryOptions(a.ref).queryKey,
      list(
        [
          row("of-cpo-new", { name: "new", lastActivityAt: minutesAgo(0) }),
          { ...b, endedAt: undefined, endedHow: undefined },
        ],
        [],
      ),
    ),
  );
  await waitFor(() => expect(screen.getAllByRole("link", { name: /, idle,/ })).toHaveLength(2));
  expect(screen.queryByText("other")).toBeNull();
});

test("after a Restore whose session the live list doesn't show, focus goes to the Archived disclosure", async () => {
  localStorage.clear();
  const a = parent(2);
  const b = archivedRow("of-cpo-pricing", { name: "pricing" });
  const other = archivedRow("of-cpo-other", { name: "other", endedAt: "2025-12-02T12:00:00" });
  const { api } = setup(a, list([], [b, other]));
  api.on(`POST /api/agents/${b.ref}/unarchive`, () => json({ agent: agentSummary() }));
  await openByKeyboard("Ended sessions · 2");
  onSessions(api, a.ref, () => json(list([], [other])));
  await pressByKeyboard("Restore pricing");
  const toggle = await screen.findByRole("button", { name: "Ended sessions · 1" });
  await waitFor(() => expect(toggle).toHaveFocus());
});

test("Delete session… from an archived row: the row leaves the list and the page stays where it is", async () => {
  localStorage.clear();
  const a = parent(2);
  const b = archivedRow("of-cpo-pricing", { name: "pricing" });
  const other = archivedRow("of-cpo-other", { name: "other", endedAt: "2025-12-02T12:00:00" });
  const { api, router } = setup(a, list([], [b, other]));
  api.on(`DELETE /api/agents/${b.ref}`, () => new Response(null, { status: 204 }));
  await userEvent.click(await screen.findByRole("button", { name: "Ended sessions · 2" }));
  await userEvent.click(screen.getByRole("button", { name: SESSION_MENU }));
  await userEvent.click(await screen.findByRole("menuitem", { name: "Delete session…" }));
  const dialog = await screen.findByRole("alertdialog", { name: "Delete pricing?" });
  let read: (r: Response) => void = () => {};
  const reads = api.calls.length;
  onSessions(api, a.ref, () => new Promise<Response>((r) => (read = r)));
  await userEvent.click(within(dialog).getByRole("button", { name: "Delete session" }));
  await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
  // The parent's list is read again; the pointer is back in the section (the hold is on) as the answer comes.
  await waitFor(() =>
    expect(api.calls.slice(reads).map((c) => `${c.method} ${c.url}`)).toContain(
      `GET /api/agents/${a.ref}/sessions?show=live`,
    ),
  );
  await userEvent.hover(screen.getByRole("button", { name: "Ended sessions · 2" }));
  await act(async () => read(json(list([], [other]))));
  await waitFor(() => expect(screen.queryByText("pricing")).toBeNull());
  expect(screen.getByText("other")).toBeInTheDocument();
  expect(router.state.location.pathname).toBe("/");
});

test("the hold covers the whole section: the pointer on the Archived disclosure holds the live list", async () => {
  localStorage.clear();
  const a = parent(2);
  const one = row("of-cpo-one", { name: "one" });
  const archived = [archivedRow("of-cpo-old", { name: "old" })];
  const { qc } = setup(a, list([one], archived));
  const toggle = await screen.findByRole("button", { name: "Ended sessions · 1" });
  await userEvent.hover(toggle);
  act(() =>
    qc.setQueryData(
      sessionsQueryOptions(a.ref).queryKey,
      list([row("of-cpo-new", { name: "new", lastActivityAt: minutesAgo(0) }), one], archived),
    ),
  );
  expect(screen.getAllByRole("link")).toHaveLength(1);
  expect(screen.getByRole("heading", { name: "Sessions · 1" })).toBeInTheDocument();
  await userEvent.unhover(toggle);
  await waitFor(() => expect(screen.getAllByRole("link")).toHaveLength(2));
  expect(screen.getByRole("heading", { name: "Sessions · 2" })).toBeInTheDocument();
});

test("the hold covers the whole section: focus on a live row holds the archived list", async () => {
  localStorage.clear();
  const a = parent(3);
  const one = row("of-cpo-one", { name: "one" });
  const { qc } = setup(
    a,
    list([one], [archivedRow("of-cpo-a", { name: "a" }), archivedRow("of-cpo-b", { name: "b" })]),
  );
  await openByKeyboard("Ended sessions · 2");
  act(() => (document.activeElement as HTMLElement).blur());
  const link = screen.getByRole("link", { name: /^one,/ });
  act(() => link.focus());
  act(() =>
    qc.setQueryData(
      sessionsQueryOptions(a.ref).queryKey,
      list([one], [archivedRow("of-cpo-b", { name: "b" })]),
    ),
  );
  expect(screen.getByText("a")).toBeInTheDocument();
  act(() => link.blur());
  await waitFor(() => expect(screen.queryByText("a")).toBeNull());
});

// ---- Fix wave 4 ----

test("after a Restore, focus a person moved elsewhere is not pulled back to the row", async () => {
  localStorage.clear();
  const a = parent(2);
  const b = archivedRow("of-cpo-pricing", { name: "pricing" });
  const other = archivedRow("of-cpo-other", { name: "other", endedAt: "2025-12-02T12:00:00" });
  const { api } = setup(a, list([], [b, other]));
  api.on(`POST /api/agents/${b.ref}/unarchive`, () => json({ agent: agentSummary() }));
  await openByKeyboard("Ended sessions · 2");
  let read: (r: Response) => void = () => {};
  onSessions(api, a.ref, () => new Promise<Response>((r) => (read = r)));
  const outside = document.createElement("button");
  document.body.append(outside);
  await pressByKeyboard("Restore pricing");
  await waitFor(() => expect(api.calls.some((c) => c.method === "POST")).toBe(true));
  act(() => outside.focus());
  await act(async () =>
    read(json(list([{ ...b, endedAt: undefined, endedHow: undefined }], [other]))),
  );
  await screen.findByRole("link", { name: /^pricing,/ });
  expect(outside).toHaveFocus();
  outside.remove();
});

test("after a Restore whose read fails, focus is not placed by some later read", async () => {
  localStorage.clear();
  const a = parent(2);
  const b = archivedRow("of-cpo-pricing", { name: "pricing" });
  const other = archivedRow("of-cpo-other", { name: "other", endedAt: "2025-12-02T12:00:00" });
  const { api, qc } = setup(a, list([], [b, other]));
  api.on(`POST /api/agents/${b.ref}/unarchive`, () => json({ agent: agentSummary() }));
  await openByKeyboard("Ended sessions · 2");
  onSessions(api, a.ref, () => new Response("no", { status: 500 }));
  await pressByKeyboard("Restore pricing");
  await waitFor(() =>
    expect(qc.getQueryState(sessionsQueryOptions(a.ref).queryKey)?.status).toBe("error"),
  );
  const body = document.body;
  act(() => (document.activeElement as HTMLElement | null)?.blur());
  act(() =>
    qc.setQueryData(
      sessionsQueryOptions(a.ref).queryKey,
      list([{ ...b, endedAt: undefined, endedHow: undefined }], [other]),
    ),
  );
  await screen.findByRole("link", { name: /^pricing,/ });
  expect(document.activeElement).toBe(body);
});

test("Restore from the row's menu: focus goes to the restored session's live row", async () => {
  localStorage.clear();
  const a = parent(2);
  const b = archivedRow("of-cpo-pricing", { name: "pricing" });
  const other = archivedRow("of-cpo-other", { name: "other", endedAt: "2025-12-02T12:00:00" });
  const { api } = setup(a, list([], [b, other]));
  api.on(`POST /api/agents/${b.ref}/unarchive`, () => json({ agent: agentSummary() }));
  await openByKeyboard("Ended sessions · 2");
  onSessions(api, a.ref, () =>
    json(list([{ ...b, endedAt: undefined, endedHow: undefined }], [other])),
  );
  await openByKeyboard(SESSION_MENU);
  await userEvent.keyboard("{ArrowDown}");
  await userEvent.click(await screen.findByRole("menuitem", { name: "Restore" }));
  const restored = await screen.findByRole("link", { name: /^pricing,/ });
  await waitFor(() => expect(restored).toHaveFocus());
});

test("Delete from the row's menu: focus goes to the Archived disclosure, not the page", async () => {
  localStorage.clear();
  const a = parent(2);
  const b = archivedRow("of-cpo-pricing", { name: "pricing" });
  const other = archivedRow("of-cpo-other", { name: "other", endedAt: "2025-12-02T12:00:00" });
  const { api } = setup(a, list([], [b, other]));
  api.on(`DELETE /api/agents/${b.ref}`, () => new Response(null, { status: 204 }));
  await openByKeyboard("Ended sessions · 2");
  onSessions(api, a.ref, () => json(list([], [other])));
  await openByKeyboard(SESSION_MENU);
  await userEvent.click(await screen.findByRole("menuitem", { name: "Delete session…" }));
  const dialog = await screen.findByRole("alertdialog", { name: "Delete pricing?" });
  await userEvent.click(within(dialog).getByRole("button", { name: "Delete session" }));
  const toggle = await screen.findByRole("button", { name: "Ended sessions · 1" });
  await waitFor(() => expect(toggle).toHaveFocus());
});
