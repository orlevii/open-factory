import type { AgentSummary } from "@open-factory/shared";
import { act, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, expect, test, vi } from "vitest";
import type { Session } from "@/lib/session";
import type { WsOptions } from "@/lib/ws";
import { json, mockApi } from "@/test/mock-api";
import { refFor } from "@/test/refs";
import { alice, renderApp, aliceWithChief as withChief } from "@/test/render-app";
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
const chief = (over: Partial<AgentSummary> = {}) =>
  agentSummary({
    handle: "alice-cos",
    displayName: "Chief of Staff",
    chiefOfStaff: true,
    reportsTo: { kind: "human", ref: alice.user.ref, handle: "alice" },
    ...over,
  });
const dev = agentSummary({ handle: "dev", displayName: "Dev agent" });

function api(agents: AgentSummary[], byAgent: Record<string, number> = {}) {
  return mockApi({
    "GET /api/agents?ended=exclude": () => json({ agents, running: { count: 0 } }),
    "GET /api/agents?ended=only": () => json({ agents: [], more: false, running: { count: 0 } }),
    "GET /api/inbox?": () => json({ chats: [], items: [], nextCursor: null }),
    "GET /api/inbox/unread-count": () =>
      json({ count: Object.values(byAgent).reduce((s, n) => s + n, 0), byAgent }),
  });
}

beforeEach(() => localStorage.clear());

test.each([
  ["working", { [cos]: 2 }, "Chief of Staff, working, 2 unread"],
  ["idle", {}, "Chief of Staff, idle"],
] as const)(
  "the slot names the Chief of Staff with its status and unread count (%s)",
  async (status, byAgent, name) => {
    api([chief({ status }), dev], byAgent);
    renderApp("/inbox", withChief);
    const slot = await screen.findByRole("link", { name });
    expect(slot).toHaveAttribute("href", `/agents/${cos}/chat`);
    expect(slot).not.toHaveAttribute("aria-current");
  },
);

test.each(["chat", "session", "browser", "config", "files", "usage"])(
  "the slot is the current page on its agent's %s, and the Agents row isn't",
  async (view) => {
    api([chief(), dev]);
    const { router } = renderApp(`/agents/${cos}/${view}`, withChief);
    expect(await screen.findByRole("link", { name: "Chief of Staff, idle" })).toHaveAttribute(
      "aria-current",
      "page",
    );
    // On that page itself, not on one it redirected to.
    await waitFor(() => expect(router.state.status).toBe("idle"));
    expect(router.state.location.pathname).toBe(`/agents/${cos}/${view}`);
    expect(screen.getByRole("link", { name: "Agents" })).not.toHaveAttribute("aria-current");
  },
);

test("with none, the slot reads 'Meet your Chief of Staff' and opens step 2", async () => {
  api([dev]);
  renderApp("/inbox", skipped);
  const nav = await screen.findByRole("navigation", { name: "Main" });
  const slot = screen.getAllByRole("link", { name: "Meet your Chief of Staff" })[0] as HTMLElement;
  expect(slot).toHaveAttribute("href", "/onboarding?step=2");
  // Above the nav, under Search.
  expect(slot.compareDocumentPosition(nav) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(
    screen.getByRole("button", { name: "Search" }).compareDocumentPosition(slot) &
      Node.DOCUMENT_POSITION_FOLLOWING,
  ).toBeTruthy();
});

test("the agent tree doesn't list it", async () => {
  api([chief({ status: "working" }), dev]);
  const { router } = renderApp("/agents", withChief);
  const tree = await screen.findByRole("tree", { name: "Agents" });
  expect(within(tree).getByRole("treeitem", { name: /^Dev agent/ })).toBeInTheDocument();
  expect(within(tree).queryByRole("treeitem", { name: /^Chief of Staff/ })).toBeNull();
  // The Agents index neither.
  const main = screen.getByRole("main");
  expect(await within(main).findByText("Dev agent")).toBeInTheDocument();
  expect(within(main).queryByText("Chief of Staff")).toBeNull();
  expect(router.state.location.pathname).toBe("/agents");
});

test("with only the Chief of Staff, the Agents index shows its empty state", async () => {
  api([chief()]);
  renderApp("/agents", withChief);
  const main = await screen.findByRole("main");
  expect(await within(main).findByText("No agents yet.")).toBeInTheDocument();
});

test("a rename of the Chief of Staff relabels the slot from /api/me", async () => {
  const mock = api([chief(), dev]);
  renderApp("/inbox", withChief);
  await screen.findByRole("link", { name: "Chief of Staff, idle" });
  mock.on("GET /api/me", () =>
    json({ ...withChief.user, chiefOfStaff: { ref: cos, displayName: "Penny" } }),
  );
  act(() =>
    ws.onMessage?.({
      type: "principal_updated",
      principal: {
        id: "a1",
        ref: cos,
        kind: "agent",
        handle: "alice-cos",
        name: "Penny",
        state: "live",
        avatar: { avatarVersion: null, color: null },
      },
    }),
  );
  expect(await screen.findByRole("link", { name: "Penny, idle" })).toHaveAttribute(
    "href",
    `/agents/${cos}/chat`,
  );
});
