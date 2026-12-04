import type { ServerMessage } from "@open-factory/shared";
import { act, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { fakeMatchMedia } from "@/test/fake-match-media";
import { json, mockApi } from "@/test/mock-api";
import { refFor } from "@/test/refs";
import { alice, renderApp } from "@/test/render-app";

vi.mock("@/lib/auth-client", () => ({ authClient: { getSession: vi.fn() } }));
const ws = vi.hoisted(() => ({
  onMessage: undefined as undefined | ((m: ServerMessage) => void),
}));
vi.mock("@/lib/ws", () => ({
  connectWs: (o: { onMessage?: (m: ServerMessage) => void; onOpen?: () => void }) => {
    ws.onMessage = o.onMessage;
    setTimeout(() => o.onOpen?.(), 0);
    return { close() {}, status: () => "open", send: () => true };
  },
}));

const originalMatchMedia = window.matchMedia;
const REASON = "Log in to X with the team account";

type Handoff = {
  id: string;
  reason: string;
  state: "open" | "handed_back" | "replaced" | "ended" | "expired";
  resolvedBy?: { ref: string; handle: string };
  at: string;
  updatedAt?: string;
  expiresAt?: string;
};
/** A `handoff_requested` notice as GET /api/inbox sends it (viewport spec §6.3). */
const handoffItem = (o: Partial<Handoff> = {}, item: Record<string, unknown> = {}) => ({
  id: "i1",
  messageId: "m-i1",
  kind: "notice",
  read: false,
  from: { kind: "factory" },
  about: "ada",
  to: "@alice",
  preview: `<@${refFor("ada")}> asked you to take over its browser.`,
  urgent: false,
  createdAt: new Date(2026, 11, 3, 14, 20).toISOString(),
  notice: "handoff_requested",
  handoff: {
    id: "h1",
    reason: REASON,
    state: "open",
    at: new Date(2026, 11, 3, 14, 20).toISOString(),
    ...o,
  },
  link: { kind: "session", agentRef: refFor("ada") },
  ...item,
});

let items: unknown[];
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(2026, 11, 3, 15, 0));
  items = [handoffItem()];
  mockApi({
    "GET /api/inbox?": () => json({ chats: [], items, nextCursor: null }),
    "GET /api/inbox/unread-count": () => json({ count: 1, byAgent: {} }),
  });
});
afterEach(() => {
  vi.useRealTimers();
  window.matchMedia = originalMatchMedia;
  vi.unstubAllGlobals();
});

const pane = () => screen.getByRole("region", { name: "Reading pane" });
async function open(o: Partial<Handoff> = {}, width = 1280, item: Record<string, unknown> = {}) {
  items = [handoffItem(o, item)];
  fakeMatchMedia.installWidth(width);
  renderApp("/inbox?item=i1", alice);
  await within(await screen.findByRole("region", { name: "Reading pane" })).findByText(
    /asked you to take over its browser/,
  );
}

test("the pane shows the reason as plain text and Open browser links to the Browser view", async () => {
  await open();
  const p = pane();
  expect(within(p).getByText(REASON)).toBeInTheDocument();
  expect(within(p).getByRole("link", { name: "Open browser" })).toHaveAttribute(
    "href",
    `/agents/${refFor("ada")}/browser`,
  );
  // The pane's own action replaces the header's link; no reply.
  expect(within(p).queryByRole("link", { name: /^Open (chat|in session)$/ })).toBeNull();
  expect(within(p).queryByRole("textbox")).toBeNull();
  expect(within(p).queryByRole("combobox")).toBeNull();
});

test.each([
  ["open", {}, "Open since 14:20"],
  [
    "handed back by you",
    {
      state: "handed_back" as const,
      resolvedBy: { ref: refFor("alice"), handle: "alice" },
      at: new Date(2026, 11, 3, 14, 32).toISOString(),
    },
    "You handed it back · 14:32",
  ],
  [
    "handed back by <name>",
    {
      state: "handed_back" as const,
      resolvedBy: { ref: refFor("sam"), handle: "sam" },
      at: new Date(2026, 11, 3, 14, 32).toISOString(),
    },
    "Handed back by @sam · 14:32",
  ],
  [
    "handed back by the factory",
    { state: "handed_back" as const, at: new Date(2026, 11, 3, 14, 32).toISOString() },
    "Handed back · 14:32",
  ],
  ["replaced", { state: "replaced" as const }, "Replaced by a newer request"],
  ["ended", { state: "ended" as const }, "Ended: @ada was archived or terminated"],
  [
    "expired",
    { state: "expired" as const, at: new Date(2026, 11, 3, 11, 51).toISOString() },
    "Expired · 11:51",
  ],
])("%s: the state line reads its live state", async (_name, o, line) => {
  await open(o);
  const state = within(pane()).getByRole("status");
  expect(state).toHaveTextContent(new RegExp(`^${line}$`));
});

test("a request handed back on a previous day shows its date with the time, the full timestamp in its title", async () => {
  const at = new Date(2026, 11, 2, 9, 5);
  await open({
    state: "handed_back",
    resolvedBy: { ref: refFor("sam"), handle: "sam" },
    at: at.toISOString(),
  });
  const state = within(pane()).getByRole("status");
  expect(state).toHaveTextContent(/^Handed back by @sam · 2 Dec, 09:05$/);
  expect(within(state).getByText("2 Dec, 09:05")).toHaveAttribute("title", at.toLocaleString());
});

test("a request open since a previous day says so with the date", async () => {
  const at = new Date(2026, 11, 2, 11, 51);
  await open({ at: at.toISOString() });
  const state = within(pane()).getByRole("status");
  expect(state).toHaveTextContent(/^Open since 2 Dec, 11:51$/);
  expect(within(state).getByText("2 Dec, 11:51")).toHaveAttribute("title", at.toLocaleString());
});

test.each([
  ["open", { state: "open" as const }, "default"],
  [
    "handed back",
    { state: "handed_back" as const, resolvedBy: { ref: refFor("sam"), handle: "sam" } },
    "ghost",
  ],
  ["replaced", { state: "replaced" as const }, "ghost"],
  ["ended", { state: "ended" as const }, null],
  ["expired", { state: "expired" as const }, null],
])(
  "%s: Open browser is the primary only while open, a ghost after, gone once ended",
  async (_name, o, variant) => {
    await open(o);
    const link = within(pane()).queryByRole("link", { name: "Open browser" });
    if (variant === null) expect(link).toBeNull();
    else expect(link).toHaveAttribute("data-variant", variant);
  },
);

test("without the agent's handle the pane says the agent, lowercase mid-sentence", async () => {
  await open({ state: "ended" }, 1280, { about: undefined });
  const p = pane();
  expect(within(p).getByText(/asked you to take over its browser/)).toHaveTextContent(
    /^The agent asked you to take over its browser\.$/,
  );
  expect(within(p).getByRole("status")).toHaveTextContent(
    /^Ended: the agent was archived or terminated$/,
  );
});

test("markdown in the reason is shown literally", async () => {
  const reason = "**Log in** to [X](https://evil.example) as <@abc> _now_";
  await open({ reason });
  const p = pane();
  const shown = within(p).getByText(reason);
  // Bidi-isolated, plain text: nothing the agent wrote becomes markup or a link.
  expect(shown.tagName).toBe("BDI");
  expect(p.querySelector("strong, em, a[href*='evil']")).toBeNull();
  expect(within(p).queryByRole("link", { name: "X" })).toBeNull();
});

test("an invisible or bidi control in the reason shows as a token", async () => {
  await open({ reason: "Log in‮ to X" });
  expect(within(pane()).getByText("Log in⟨U+202E⟩ to X")).toBeInTheDocument();
});

test("the state follows the item: inbox_changed brings the hand-back", async () => {
  await open();
  expect(within(pane()).getByRole("status")).toHaveTextContent(/^Open since 14:20$/);
  items = [
    handoffItem({
      state: "handed_back",
      resolvedBy: { ref: refFor("sam"), handle: "sam" },
      at: new Date(2026, 11, 3, 14, 40).toISOString(),
    }),
  ];
  act(() => ws.onMessage?.({ type: "inbox_changed" }));
  await waitFor(() =>
    expect(within(pane()).getByRole("status")).toHaveTextContent("Handed back by @sam · 14:40"),
  );
});

test("below 1024px the row opens the pane full-width, with Back", async () => {
  await open({}, 375);
  expect(within(pane()).getByText(REASON)).toBeInTheDocument();
  expect(screen.getByRole("link", { name: "Back" })).toHaveAttribute("href", "/inbox");
});

test.each([
  ["open", {}, "Open", ", open"],
  ["handed back", { state: "handed_back" as const }, "Handed back", ", handed back"],
  ["replaced", { state: "replaced" as const }, "Replaced", ", replaced"],
  ["ended", { state: "ended" as const }, "Ended", ", ended"],
  ["expired", { state: "expired" as const }, "Expired", ", expired"],
])(
  "the %s row says what the agent asked and its state, never the reason",
  async (_n, o, word, label) => {
    items = [handoffItem(o)];
    fakeMatchMedia.installWidth(1280);
    renderApp("/inbox", alice);
    const row = await screen.findByRole("link", { name: /From Factory about @ada/ });
    expect(row).toHaveAccessibleName(expect.stringContaining(label));
    // The state follows a separator after "about @ada" (the row's gap spaces them): "about @ada · Open".
    expect(row).toHaveTextContent(`about @ada· ${word}`);
    expect(within(row).getByText(`· ${word}`)).toBeInTheDocument();
    expect(row).toHaveTextContent(/asked you to take over its browser/);
    expect(row).not.toHaveTextContent(REASON);
    expect(row).toHaveAttribute("href", "/inbox?item=i1");
  },
);

// Browser spec §8.9, §11 (A12): the deadline is a clock time; an expired request has no buttons.
test("the pane shows 'Expires at 11:51' today and 'Expired · 11:51' with no buttons when expired", async () => {
  await open({ expiresAt: new Date(2026, 11, 3, 23, 51).toISOString() });
  expect(within(pane()).getByText(/^Expires/)).toHaveTextContent(/^Expires at 23:51$/);

  items = [handoffItem({ state: "expired", at: new Date(2026, 11, 3, 11, 51).toISOString() })];
  act(() => ws.onMessage?.({ type: "inbox_changed" }));
  await waitFor(() =>
    expect(within(pane()).getByRole("status")).toHaveTextContent(/^Expired · 11:51$/),
  );
  expect(within(pane()).queryByRole("link")).toBeNull();
  expect(within(pane()).queryByRole("button")).toBeNull();
  expect(within(pane()).queryByText(/^Expires/)).toBeNull();
});

test("a deadline on another day shows its date", async () => {
  await open({ expiresAt: new Date(2026, 11, 4, 14, 20).toISOString() });
  expect(within(pane()).getByText(/^Expires/)).toHaveTextContent(/^Expires 4 Dec, 14:20$/);
});

test("an expiry on a previous day shows its date", async () => {
  await open({ state: "expired", at: new Date(2026, 11, 2, 11, 51).toISOString() });
  expect(within(pane()).getByRole("status")).toHaveTextContent(/^Expired · 2 Dec, 11:51$/);
});

test("an expiry today under an item from another day says 'Expired today'", async () => {
  await open({ state: "expired", at: new Date(2026, 11, 3, 8, 30).toISOString() }, 1280, {
    createdAt: new Date(2026, 11, 2, 8, 30).toISOString(),
  });
  expect(within(pane()).getByRole("status")).toHaveTextContent(/^Expired today · 08:30$/);
});

test("a same-person update shows 'Updated · <time>' and the new reason", async () => {
  await open({
    reason: "Enter the 2FA code",
    updatedAt: new Date(2026, 11, 3, 14, 32).toISOString(),
    expiresAt: new Date(2026, 11, 4, 14, 32).toISOString(),
  });
  const p = pane();
  expect(within(p).getByText("Enter the 2FA code")).toBeInTheDocument();
  expect(within(p).getByText(/^Updated/)).toHaveTextContent(/^Updated · 14:32$/);
  expect(within(p).getByRole("status")).toHaveTextContent(/^Open since 14:20$/);
});

test("a request never updated shows no update line", async () => {
  await open();
  expect(within(pane()).queryByText(/^Updated/)).toBeNull();
});
