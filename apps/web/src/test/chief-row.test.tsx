import type { AgentSummary } from "@open-factory/shared";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, expect, test, vi } from "vitest";
import type { Session } from "@/lib/session";
import type { WsOptions } from "@/lib/ws";
import { json, mockApi } from "@/test/mock-api";
import { refFor } from "@/test/refs";
import { alice, renderApp } from "@/test/render-app";
import { agentSummary } from "@/test/session-fixtures";

vi.mock("@/lib/auth-client", () => ({ authClient: { getSession: vi.fn() } }));
const ws = vi.hoisted(() => ({ onMessage: undefined as WsOptions["onMessage"] }));
vi.mock("@/lib/ws", () => ({
  connectWs: (opts: WsOptions) => {
    ws.onMessage = opts.onMessage;
    return { close() {}, status: () => "connecting", send: () => true };
  },
}));

const cos = refFor("alice-cos");
const skipped: Session = { user: { ...alice.user, onboarding: "skipped" } };
const withChief: Session = {
  user: { ...alice.user, chiefOfStaff: { ref: cos, displayName: "Penny" } },
};
const chief = (over: Partial<AgentSummary> = {}) =>
  agentSummary({
    handle: "alice-cos",
    displayName: "Penny",
    chiefOfStaff: true,
    reportsTo: { kind: "human", ref: alice.user.ref, handle: "alice" },
    ...over,
  });
// Sorts before "Penny" by name, so only the Chief of Staff rule puts Penny first.
const ada = agentSummary({ handle: "ada", displayName: "Ada" });
const dev = agentSummary({
  handle: "dev",
  displayName: "Dev agent",
  reportsTo: { kind: "agent", ref: refFor("ada"), handle: "ada" },
});

function api(agents: AgentSummary[], byAgent: Record<string, number> = {}) {
  return mockApi({
    "GET /api/agents?ended=exclude": () => json({ agents, running: { count: 0 } }),
    "GET /api/agents?ended=only": () => json({ agents: [], more: false, running: { count: 0 } }),
    "GET /api/inbox?": () => json({ chats: [], items: [], nextCursor: null }),
    "GET /api/inbox/unread-count": () =>
      json({ count: Object.values(byAgent).reduce((s, n) => s + n, 0), byAgent }),
    "GET /api/usage/agents?": () => json({ agents: [] }),
  });
}

beforeEach(() => localStorage.clear());

const sidebar = () =>
  document.querySelector<HTMLElement>('[data-sidebar="sidebar"]') as HTMLElement;
const tree = () => screen.findByRole("tree", { name: "Agents" });

test("the Chief of Staff is the tree's first row, top level, with its star", async () => {
  api([ada, dev, chief()]);
  renderApp("/inbox", withChief);
  const rows = within(await tree()).getAllByRole("treeitem");
  const first = rows[0] as HTMLElement;
  expect(first).toHaveAttribute("href", `/agents/${cos}/chat`);
  expect(first).toHaveAttribute("aria-level", "1");
  expect(first).toHaveAccessibleName(/^Penny, ?Chief of Staff, @alice-cos/);
  expect(within(first).getByRole("img", { name: "Chief of Staff" })).toBeInTheDocument();
  expect(rows.map((r) => r.getAttribute("data-agent-row"))).toEqual([
    cos,
    refFor("ada"),
    refFor("dev"),
  ]);
  // No other row carries the star.
  expect(within(rows[1] as HTMLElement).queryByRole("img", { name: "Chief of Staff" })).toBeNull();
});

test("its row's tooltip names the role, so the star means something to a sighted user too", async () => {
  api([ada, chief()]);
  renderApp("/inbox", withChief);
  const first = within(await tree()).getAllByRole("treeitem")[0] as HTMLElement;
  await userEvent.hover(within(first).getByText("Penny", { selector: "span:not(.sr-only)" }));
  expect(await screen.findByRole("tooltip")).toHaveTextContent(
    /^Penny · Chief of Staff · @alice-cos/,
  );
});

test("with the default name, the row's tooltip doesn't say 'Chief of Staff' twice", async () => {
  api([ada, chief({ displayName: "Chief of Staff" })]);
  renderApp("/inbox", withChief);
  const first = within(await tree()).getAllByRole("treeitem")[0] as HTMLElement;
  await userEvent.hover(
    within(first).getByText("Chief of Staff", { selector: "span:not(.sr-only)" }),
  );
  expect(await screen.findByRole("tooltip")).toHaveTextContent(/^Chief of Staff · @alice-cos/);
});

test("no pinned slot: the tree row is the sidebar's only link to its chat", async () => {
  api([ada, chief()]);
  renderApp("/inbox", withChief);
  await tree();
  expect(
    document.querySelectorAll(`[data-sidebar="sidebar"] a[href="/agents/${cos}/chat"]`),
  ).toHaveLength(1);
});

test("its row shows the working tooth's status and its unread count, like any agent row", async () => {
  api([ada, chief({ status: "working" })], { [cos]: 2 });
  renderApp("/inbox", withChief);
  const first = within(await tree()).getAllByRole("treeitem")[0] as HTMLElement;
  await waitFor(() => expect(first).toHaveAccessibleName(/, 2 unread$/));
  expect(first).toHaveAccessibleName(/Working/);
});

test.each(["chat", "session", "browser", "config", "files", "usage"])(
  "its row is the current page on its agent's %s, and the Agents row isn't",
  async (view) => {
    api([ada, chief()]);
    const { router } = renderApp(`/agents/${cos}/${view}`, withChief);
    const first = within(await tree()).getAllByRole("treeitem")[0] as HTMLElement;
    await waitFor(() => expect(first).toHaveAttribute("aria-current", "page"));
    // On that page itself, not on one it redirected to.
    await waitFor(() => expect(router.state.status).toBe("idle"));
    expect(router.state.location.pathname).toBe(`/agents/${cos}/${view}`);
    expect(screen.getByRole("link", { name: "Agents" })).not.toHaveAttribute("aria-current");
  },
);

test("with none, the first row reads 'Meet your Chief of Staff' and opens step 2", async () => {
  api([ada]);
  renderApp("/inbox", skipped);
  const t = await tree();
  const meet = within(sidebar()).getByRole("link", { name: "Meet your Chief of Staff" });
  expect(meet).toHaveAttribute("href", "/onboarding?step=2");
  // Under the Agents row, before every agent row; no longer above the nav.
  expect(screen.getByRole("navigation", { name: "Agents" })).toContainElement(meet);
  expect(meet.compareDocumentPosition(t) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  const main = screen.getByRole("navigation", { name: "Main" });
  expect(main.compareDocumentPosition(meet) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
});

test("with none and no agents, the Meet row still leads, above the empty line", async () => {
  api([]);
  renderApp("/inbox", skipped);
  await screen.findByRole("navigation", { name: "Main" });
  const meet = await within(sidebar()).findByRole("link", { name: "Meet your Chief of Staff" });
  const empty = await screen.findByText("No agents yet.", { selector: "[data-sidebar] p" });
  expect(meet.compareDocumentPosition(empty) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
});

test.each([
  ["with a Chief of Staff", withChief, [ada, chief()]],
  ["without one", skipped, [ada]],
] as const)(
  "a collapsed Agents tree hides it like every agent (%s)",
  async (_, session, agents) => {
    localStorage.setItem("of-tree-collapsed", "true");
    api([...agents]);
    renderApp("/inbox", session);
    expect(await screen.findByRole("button", { name: "Expand agents" })).toBeInTheDocument();
    expect(screen.queryByRole("tree", { name: "Agents" })).toBeNull();
    expect(within(sidebar()).queryByRole("link", { name: "Meet your Chief of Staff" })).toBeNull();
    expect(
      document.querySelector(`[data-sidebar="sidebar"] a[href="/agents/${cos}/chat"]`),
    ).toBeNull();
  },
);

test("the Agents index lists it first, with its star", async () => {
  api([ada, dev, chief()]);
  renderApp("/agents", withChief);
  const main = await screen.findByRole("main");
  const list = await within(main).findByRole("list", { name: "Agents" });
  const items = within(list).getAllByRole("listitem");
  const first = items[0] as HTMLElement;
  expect(within(first).getByRole("link", { name: /Penny/ })).toHaveAttribute(
    "href",
    `/agents/${cos}/chat`,
  );
  expect(within(first).getByRole("img", { name: "Chief of Staff" })).toBeInTheDocument();
  expect(items).toHaveLength(3);
  expect(within(items[1] as HTMLElement).queryByRole("img", { name: "Chief of Staff" })).toBeNull();
});

test("on the Agents index a tap on the star shows 'Chief of Staff' and stays on the page", async () => {
  api([ada, chief()]);
  const { router } = renderApp("/agents", withChief);
  const main = await screen.findByRole("main");
  const list = await within(main).findByRole("list", { name: "Agents" });
  await userEvent.click(within(list).getByRole("img", { name: "Chief of Staff" }));
  expect(await screen.findByRole("tooltip")).toHaveTextContent("Chief of Staff");
  expect(router.state.location.pathname).toBe("/agents");
});

test("the Agents index never shows a Meet row", async () => {
  api([ada]);
  renderApp("/agents", skipped);
  const main = await screen.findByRole("main");
  await within(main).findByRole("list", { name: "Agents" });
  expect(within(main).queryByRole("link", { name: "Meet your Chief of Staff" })).toBeNull();
});
