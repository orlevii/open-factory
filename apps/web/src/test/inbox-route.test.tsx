import type { ServerMessage } from "@brownie/shared";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { fakeMatchMedia } from "@/test/fake-match-media";
import { json, type MockApi, mockApi } from "@/test/mock-api";
import { refFor } from "@/test/refs";
import { alice, renderApp } from "@/test/render-app";
import { detail } from "@/test/session-fixtures";

vi.mock("@/lib/auth-client", () => ({ authClient: { getSession: vi.fn() } }));
vi.mock("@/lib/ws", () => ({
  connectWs: (o: { onOpen?: () => void }) => {
    setTimeout(() => o.onOpen?.(), 0);
    return { close() {}, status: () => "open", send: (_: ServerMessage) => true };
  },
}));

const original = window.matchMedia;
afterEach(() => {
  window.matchMedia = original;
  vi.unstubAllGlobals();
});

const BODY =
  "@a and @b exchanged 22 messages in 3 minutes; further messages between them are held.";
const base = {
  messageId: "m",
  kind: "notice",
  read: true,
  from: { kind: "system" },
  to: "@alice",
  urgent: false,
  createdAt: new Date(2026, 10, 25, 13, 50).toISOString(),
};
const hold = {
  ...base,
  id: "hold1",
  about: "a",
  preview: BODY,
  notice: "loop_held",
  loopHold: {
    id: "h1",
    agents: [
      { ref: refFor("a"), handle: "a", status: "live" },
      { ref: refFor("b"), handle: "b", status: "live" },
    ],
    waiting: 4,
    sentOn: 0,
    resumedAt: null,
    resumedBy: null,
  },
  link: { kind: "session", agentRef: refFor("a") },
};
const mention = {
  ...base,
  id: "men1",
  kind: "mention",
  from: { kind: "agent", ref: refFor("dev"), handle: "dev" },
  preview: "ping",
  task: { key: "T-7", title: "Seven" },
  link: { kind: "task", key: "T-7", commentId: "c1" },
};
const task = {
  key: "T-7",
  title: "Seven",
  status: "open",
  assignee: null,
  blockedBy: [],
  createdBy: { kind: "human", ref: refFor("alice"), handle: "alice" },
  updatedAt: base.createdAt,
  body: "",
  createdAt: base.createdAt,
  dependsOn: [],
  blocks: [],
  links: [],
  activity: [],
  usage: null,
};

let items: unknown[];
let later: unknown;
let api: MockApi;
beforeEach(() => {
  items = [hold, mention];
  later = undefined;
  api = mockApi({
    "GET /api/inbox?": () => json({ chats: [], items, nextCursor: null }),
    "GET /api/inbox/unread-count": () => json({ count: 0, byAgent: {} }),
    "GET /api/inbox/old1": () => json({ item: later }),
    [`GET /api/agents/${refFor("ada")}`]: () => json(detail()),
    "GET /api/tasks/T-7": () => json(task),
    "GET /api/agents?": () => json({ agents: [], more: false, running: { count: 0, max: 8 } }),
  });
});

const itemFetches = () => api.calls.filter((c) => /^\/api\/inbox\/(?!unread)/.test(c.url));

test("below 1024 a chat id goes to the Chat without fetching an item", async () => {
  fakeMatchMedia.installWidth(390);
  const app = renderApp(`/inbox?item=chat:${refFor("ada")}`, alice);
  await waitFor(() =>
    expect(app.router.state.location.pathname).toBe(`/agents/${refFor("ada")}/chat`),
  );
  expect(itemFetches()).toHaveLength(0);
});

test("below 1024 a hold opens full-width with Back and Resume; Back returns to the list", async () => {
  fakeMatchMedia.installWidth(390);
  const app = renderApp("/inbox?item=hold1", alice);
  expect(await screen.findByRole("button", { name: "Resume @a and @b" })).toBeInTheDocument();
  expect(screen.getByText(/exchanged 22 messages/)).toBeInTheDocument();
  expect(app.router.state.location.search).toEqual({ item: "hold1" });
  await userEvent.click(screen.getByRole("link", { name: "Back" }));
  await waitFor(() => expect(app.router.state.location.search).toEqual({}));
  expect(await screen.findByRole("heading", { name: "Inbox" })).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Resume @a and @b" })).toBeNull();
});

test("below 1024 another kind's ?item= is replaced by its own target", async () => {
  fakeMatchMedia.installWidth(390);
  const app = renderApp("/inbox?item=men1", alice);
  await waitFor(() => expect(app.router.state.location.pathname).toBe("/tasks/T-7"));
  expect(app.router.state.location.search).toEqual({ comment: "c1" });
  // replaced, not pushed: Back doesn't return to the interstitial
  expect(app.router.history.length).toBe(1);
});

test("an item outside the loaded pages is fetched and shown, never the list", async () => {
  later = { ...hold, id: "old1" };
  fakeMatchMedia.installWidth(390);
  renderApp("/inbox?item=old1", alice);
  expect(screen.queryByRole("link", { name: /From @?Brownie/ })).toBeNull();
  expect(await screen.findByRole("button", { name: "Resume @a and @b" })).toBeInTheDocument();
  expect(screen.queryByRole("heading", { name: "Inbox" })).toBeNull();
});

test.each([390, 1440])("a hold row links to /inbox?item= at %ipx", async (width) => {
  fakeMatchMedia.installWidth(width);
  renderApp("/inbox", alice);
  const row = await screen.findByRole("link", { name: /held/ });
  expect(row).toHaveAttribute("href", "/inbox?item=hold1");
});

const oldRead = {
  ...hold,
  id: "old-read",
  read: true,
  hidden: true,
  preview: "An older held loop",
};

test("Show read is a toggle button, not pressed by default; pressing it shows read items, sets aria-pressed, and Back undoes it", async () => {
  fakeMatchMedia.installWidth(1440);
  api.on("GET /api/inbox?", (_b, url) =>
    json({
      chats: [],
      items: url.includes("all=true") ? [...items, oldRead] : items,
      nextCursor: null,
    }),
  );
  const app = renderApp("/inbox", alice);
  const toggle = await screen.findByRole("button", { name: "Show read" });
  expect(toggle).toHaveAttribute("aria-pressed", "false");
  expect(screen.queryByText(/An older held loop/)).toBeNull();

  await userEvent.click(toggle);
  expect(await screen.findByText(/An older held loop/)).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Show read" })).toHaveAttribute("aria-pressed", "true");
  expect(app.router.state.location.search).toEqual({ read: true });

  app.router.history.back();
  await waitFor(() => expect(app.router.state.location.search).toEqual({}));
  await waitFor(() => expect(screen.queryByText(/An older held loop/)).toBeNull());
  expect(screen.getByRole("button", { name: "Show read" })).toHaveAttribute(
    "aria-pressed",
    "false",
  );
});

test("a deep link with read=true opens with Show read pressed", async () => {
  fakeMatchMedia.installWidth(1440);
  renderApp("/inbox?read=true", alice);
  expect(await screen.findByRole("button", { name: "Show read" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
});

test("Show read is the header's last action; Mark all read precedes it", async () => {
  fakeMatchMedia.installWidth(1440);
  api.on("GET /api/inbox/unread-count", () => json({ count: 2, byAgent: {} }));
  renderApp("/inbox", alice);
  const banner = await screen.findByRole("banner");
  await within(banner).findByRole("button", { name: "Mark all read" });
  const names = within(banner)
    .getAllByRole("button")
    .map((b) => b.textContent);
  expect(names.slice(-2)).toEqual(["Mark all read", "Show read"]);
});

const readRowLink = async () => {
  const link = (await screen.findAllByRole("link", { name: /held/ })).find((r) =>
    r.getAttribute("href")?.includes("old-read"),
  );
  if (!link) throw new Error("no read row");
  return link;
};

test("in Show read a selected read row opens from the list cache, with no request for the item", async () => {
  fakeMatchMedia.installWidth(1440);
  api.on("GET /api/inbox?", (_b, url) =>
    json({
      chats: [],
      items: url.includes("all=true") ? [...items, oldRead] : items,
      nextCursor: null,
    }),
  );
  renderApp("/inbox?read=true", alice);
  const row = await readRowLink();
  expect(row).toHaveAttribute("href", expect.stringContaining("read=true"));
  await userEvent.click(row);
  expect(await screen.findByRole("button", { name: "Resume @a and @b" })).toBeInTheDocument();
  expect(itemFetches()).toHaveLength(0);
});

test("below 1024 in Show read, an item's Back returns to /inbox?read=true", async () => {
  fakeMatchMedia.installWidth(390);
  api.on("GET /api/inbox?", (_b, url) =>
    json({
      chats: [],
      items: url.includes("all=true") ? [...items, oldRead] : items,
      nextCursor: null,
    }),
  );
  const app = renderApp("/inbox?read=true", alice);
  await userEvent.click(await readRowLink());
  expect(await screen.findByRole("button", { name: "Resume @a and @b" })).toBeInTheDocument();
  expect(itemFetches()).toHaveLength(0);
  const back = screen.getByRole("link", { name: "Back" });
  expect(back).toHaveAttribute("href", "/inbox?read=true");
  await userEvent.click(back);
  await waitFor(() => expect(app.router.state.location.search).toEqual({ read: true }));
});
