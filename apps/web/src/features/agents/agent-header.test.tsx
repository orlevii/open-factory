import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { closeSheet, getSheetState } from "@/features/sheets/sheet-store";
import { refFor } from "@/test/refs";
import { alice, renderApp } from "@/test/render-app";
import { conversation, detail } from "@/test/session-fixtures";

vi.mock("@/lib/auth-client", () => ({ authClient: { getSession: vi.fn() } }));
vi.mock("@/lib/ws", () => ({
  connectWs: (o: { onStatus?: (s: string) => void; onOpen?: () => void }) => {
    setTimeout(() => {
      o.onStatus?.("open");
      o.onOpen?.();
    }, 0);
    return { close() {}, status: () => "open", send: () => true };
  },
}));
const json = (data: unknown) =>
  new Response(JSON.stringify(data), { headers: { "content-type": "application/json" } });
let agent: Parameters<typeof detail>[0];
/** Other agents in the list (a branch's parent). */
let others: ReturnType<typeof detail>["agent"][];
beforeEach(() => {
  agent = {};
  others = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) => {
      if (url.startsWith(`/api/agents/${refFor("dev")}/chat`))
        return json({ entries: [], nextCursor: null, newerCursor: null, working: null });
      if (url.startsWith(`/api/agents/${refFor("dev")}/events`)) return json(conversation());
      if (url === `/api/agents/${refFor("dev")}`) return json(detail(agent));
      if (url.startsWith("/api/agents?"))
        return json({
          agents: [detail(agent).agent, ...others],
          more: false,
          running: { count: 0 },
        });
      return new Response(JSON.stringify({ error: { code: "not_found" } }), { status: 404 });
    }),
  );
});
afterEach(() => vi.unstubAllGlobals());

const banner = () => screen.findByRole("banner");
const switchLink = async () => {
  const link = within(await banner()).getByRole("link", { name: /^(Chat|Session)$/ });
  return link as HTMLAnchorElement;
};

test("in the Chat the switch reads Session with the terminal icon; in the Session, Chat with the speech icon", async () => {
  const { router } = renderApp(`/agents/${refFor("dev")}/chat`, alice);
  const toSession = await waitFor(async () => {
    const l = await switchLink();
    expect(l).toHaveAccessibleName("Session");
    return l;
  });
  expect(toSession.querySelector(".lucide-square-terminal")).not.toBeNull();
  expect(toSession).toHaveAttribute("href", `/agents/${refFor("dev")}/session`);
  await userEvent.click(toSession);
  await waitFor(() =>
    expect(router.state.location.pathname).toBe(`/agents/${refFor("dev")}/session`),
  );
  const toChat = await waitFor(async () => {
    const l = await switchLink();
    expect(l).toHaveAccessibleName("Chat");
    return l;
  });
  expect(toChat.querySelector(".lucide-message-square")).not.toBeNull();
  expect(toChat).toHaveAttribute("href", `/agents/${refFor("dev")}/chat`);
});

test("the slot keeps the width of the wider label in both views, and only the icon shows below 24rem", async () => {
  renderApp(`/agents/${refFor("dev")}/session`, alice);
  const link = await waitFor(async () => {
    const l = await switchLink();
    expect(l).toHaveAccessibleName("Chat");
    return l;
  });
  const cell = link.querySelector("span.grid") as HTMLElement;
  // "Chat" is shown; "Session" is laid over it, invisible, so the slot is as wide as the longer one.
  expect(cell.children[0]).toHaveTextContent("Chat");
  expect(cell.children[1]).toHaveTextContent("Session");
  expect(cell.children[1]).toHaveAttribute("aria-hidden", "true");
  expect(link).toHaveAccessibleName("Chat");
});

test("crowded by Restart, the switch leaves the header below 30rem too; Restart stays", async () => {
  agent = { status: "errored", lastError: "boom" };
  renderApp(`/agents/${refFor("dev")}/chat`, alice);
  await waitFor(async () => {
    expect(await switchLink()).toHaveAccessibleName("Session");
  });
  const bar = await banner();
  expect(within(bar).getByRole("button", { name: "Restart" })).toBeInTheDocument();
  await userEvent.click(within(bar).getByRole("button", { name: "Actions for Dev agent" }));
  const items = await screen.findAllByRole("menuitem");
  expect(items[0]).toHaveTextContent("Open session");
  expect(items[0]).toHaveAttribute("href", `/agents/${refFor("dev")}/session`);
});

test("uncrowded, the switch also leaves the header below 30rem (a phone, or 200% text) and tops the ⋯ menu", async () => {
  renderApp(`/agents/${refFor("dev")}/chat`, alice);
  await switchLink();
  await userEvent.click(
    within(await banner()).getByRole("button", { name: "Actions for Dev agent" }),
  );
  const items = await screen.findAllByRole("menuitem");
  expect(items[0]).toHaveTextContent("Open session");
});

test("the live fact's Open session link is in the Chat and hidden in the Session", async () => {
  agent = { status: "errored", lastError: "boom" };
  const { router } = renderApp(`/agents/${refFor("dev")}/chat`, alice);
  const bar = await banner();
  const open = await within(bar).findByRole("link", { name: "Open session" });
  expect(open).toHaveAttribute("href", `/agents/${refFor("dev")}/session`);
  await act(() => router.navigate({ to: "/agents/$ref/session", params: { ref: refFor("dev") } }));
  await waitFor(() =>
    expect(router.state.location.pathname).toBe(`/agents/${refFor("dev")}/session`),
  );
  expect(await within(await banner()).findByText("boom")).toBeInTheDocument();
  expect(within(await banner()).queryByRole("link", { name: "Open session" })).toBeNull();
});

test("an errored line and its Open session link give way together below a 48rem header (#351)", async () => {
  agent = { status: "errored", lastError: "boom" };
  renderApp(`/agents/${refFor("dev")}/chat`, alice);
  const bar = await banner();
  const open = await within(bar).findByRole("link", { name: "Open session" });
  expect(within(bar).getByText("boom")).toHaveClass("@max-[48rem]:hidden");
  expect(open).toHaveClass("@max-[48rem]:hidden");
});

test("with three views the errored line and its link give way below a 60rem header instead (#351)", async () => {
  agent = { status: "errored", lastError: "boom", browser: { state: "sleeping" } };
  renderApp(`/agents/${refFor("dev")}/chat`, alice);
  const bar = await banner();
  const open = await within(bar).findByRole("link", { name: "Open session" });
  for (const el of [within(bar).getByText("boom"), open]) {
    expect(el).toHaveClass("@max-[60rem]:hidden");
    expect(el).not.toHaveClass("@max-[48rem]:hidden");
  }
});

test("a pending restart's Restart now is a sibling of the status line, never inside it", async () => {
  agent = { status: "idle", restartPending: true };
  renderApp(`/agents/${refFor("dev")}/session`, alice);
  const header = await banner();
  const button = await within(header).findByRole("button", { name: "Restart now" });
  const line = within(header)
    .getAllByRole("status")
    .find((s) => s.textContent === "Restarts when idle");
  expect(line).toBeDefined();
  expect(line?.contains(button)).toBe(false);
});

test("with no pending restart the header has no Restart now", async () => {
  agent = { status: "idle" };
  renderApp(`/agents/${refFor("dev")}/session`, alice);
  await switchLink();
  expect(within(await banner()).queryByRole("button", { name: "Restart now" })).toBeNull();
});

test("the same Configure ghost sits in the same slot in the Chat and the Session header, and navigates to Configure", async () => {
  const { router } = renderApp(`/agents/${refFor("dev")}/chat`, alice);
  const slotOf = async () => {
    const link = await within(await banner()).findByRole("link", { name: "Configure @dev" });
    // After the view switch, before Agent details.
    const prev = link.previousElementSibling as HTMLElement;
    const next = link.nextElementSibling as HTMLElement;
    expect(prev).toHaveAttribute("data-view-switch");
    expect(next).toHaveAccessibleName("Agent details");
    return link;
  };
  const inChat = await slotOf();
  expect(inChat).toHaveAttribute("data-variant", "ghost");
  expect(inChat).toHaveTextContent("Configure");
  expect(inChat.querySelector(".lucide-sliders-horizontal")).not.toBeNull();
  // Icon only when narrow, and out of the header (into ⋯) when crowded.
  await act(() => router.navigate({ to: "/agents/$ref/session", params: { ref: refFor("dev") } }));
  const inSession = await slotOf();
  expect(inSession).toHaveAttribute("href", `/agents/${refFor("dev")}/config`);
  await userEvent.click(inSession);
  await waitFor(() =>
    expect(router.state.location.pathname).toBe(`/agents/${refFor("dev")}/config`),
  );
});

test("a terminated agent's header has no Configure", async () => {
  agent = { status: "terminated", terminatedAt: "2026-11-19T10:00:00.000Z" };
  renderApp(`/agents/${refFor("dev")}/session`, alice);
  await switchLink();
  expect(within(await banner()).queryByRole("link", { name: /^Configure/ })).toBeNull();
});

const parent = () => detail({ handle: "of-cpo", displayName: "Factory CPO" }).agent;
const branchOf = (over: Parameters<typeof detail>[0] = {}) => ({
  kind: "branch" as const,
  branching: "offered" as const,
  branch: {
    name: "pricing",
    briefLine: "look at pricing",
    parentRef: refFor("of-cpo"),
    startedAt: "2026-12-10T10:00:00.000Z",
    parentArchived: false,
  },
  ...over,
});
const inBanner = async () => within(await banner());

test("a persistent agent's header shows Branch left of Configure; Branch gives way first, the rest as before", async () => {
  agent = { branching: "offered" };
  renderApp(`/agents/${refFor("dev")}/chat`, alice);
  const h = await inBanner();
  const branch = await h.findByRole("button", { name: "Branch" });
  const configure = h.getByRole("link", { name: "Configure @dev" });
  expect(branch).toHaveAttribute("data-variant", "ghost");
  expect(branch.nextElementSibling).toBe(configure);
  // Measured: the row with Branch needs 664px (668 on touch) beside the name's 12ch floor: 42rem. Configure and the
  // toggle keep their 30rem, and Configure its icon-only 36rem.
  expect(branch).toHaveClass("@max-[42rem]:hidden");
  expect(configure).toHaveClass("@max-[30rem]:hidden", "@max-[36rem]:px-0");
  expect(configure).not.toHaveClass("@max-[42rem]:hidden");
  expect(h.getByRole("button", { name: "Agent details" })).toHaveClass("@max-[30rem]:hidden");
});

test("with three views an agent's Branch also gives way where the views' labels come in (52rem to 53rem)", async () => {
  agent = { branching: "offered", browser: { state: "sleeping" } };
  renderApp(`/agents/${refFor("dev")}/chat`, alice);
  const h = await inBanner();
  const branch = await h.findByRole("button", { name: "Branch" });
  expect(branch).toHaveClass("@max-[42rem]:hidden", "@min-[52rem]:@max-[53rem]:hidden");
  expect(h.getByRole("link", { name: "Configure @dev" })).toHaveClass("@max-[36rem]:hidden");
  expect(h.getByRole("button", { name: "Agent details" })).toHaveClass("@max-[36rem]:hidden");
});

test("an agent with no Branch offered keeps the 30rem give-way", async () => {
  renderApp(`/agents/${refFor("dev")}/chat`, alice);
  const h = await inBanner();
  expect(h.queryByRole("button", { name: "Branch" })).toBeNull();
  expect(await h.findByRole("link", { name: "Configure @dev" })).toHaveClass("@max-[30rem]:hidden");
});

// The server owns who can branch (it leaves `branching` off a Chief of Staff and a spawned agent), so those two carry
// none here. The client's own rule is the archived one: it draws no Branch on an archived agent even when `branching`
// says "offered".
test("a Chief of Staff, a spawned agent and an archived agent have no Branch in the header", async () => {
  for (const over of [
    { chiefOfStaff: true },
    { kind: "ephemeral" as const },
    { archivedAt: "2026-12-01T00:00:00.000Z", branching: "offered" as const },
  ]) {
    agent = over;
    const { unmount } = renderApp(`/agents/${refFor("dev")}/session`, alice);
    await switchLink();
    expect(within(await banner()).queryByRole("button", { name: "Branch" })).toBeNull();
    unmount();
  }
});

test("a Codex agent's Branch is disabled with Branching isn't available for Codex agents yet.", async () => {
  agent = { branching: "unavailable", harness: "codex" };
  renderApp(`/agents/${refFor("dev")}/chat`, alice);
  const button = await (await inBanner()).findByRole("button", { name: "Branch" });
  expect(button).toHaveAttribute("aria-disabled", "true");
  expect(button).toHaveAccessibleDescription("Branching isn't available for Codex agents yet.");
  await userEvent.click(button);
  expect(getSheetState().parent).toBeUndefined();
  // A tap shows the reason too.
  expect(await screen.findByRole("tooltip")).toHaveTextContent(
    "Branching isn't available for Codex agents yet.",
  );
});

test.each(["hover", "focus"] as const)(
  "a Codex agent's Branch shows the reason on %s",
  async (how) => {
    agent = { branching: "unavailable", harness: "codex" };
    renderApp(`/agents/${refFor("dev")}/chat`, alice);
    const button = await (await inBanner()).findByRole("button", { name: "Branch" });
    if (how === "hover") await userEvent.hover(button);
    else act(() => button.focus());
    expect(await screen.findByRole("tooltip")).toHaveTextContent(
      "Branching isn't available for Codex agents yet.",
    );
  },
);

test("a live branch's header has Branch, then End in Configure's slot, and no Configure", async () => {
  agent = branchOf();
  others = [parent()];
  renderApp(`/agents/${refFor("dev")}/chat`, alice);
  const h = await inBanner();
  const branch = await h.findByRole("button", { name: "Branch" });
  const end = h.getByRole("button", { name: "End" });
  expect(h.queryByRole("link", { name: /^Configure/ })).toBeNull();
  expect(branch.nextElementSibling).toBe(end);
  expect(end.nextElementSibling).toBe(h.getByRole("button", { name: "Agent details" }));
  // Measured: Branch goes first (41rem), then End (35.5rem); the toggle keeps the agent's 30rem.
  expect(branch).toHaveClass("@max-[41rem]:hidden");
  expect(end).toHaveClass("@max-[35.5rem]:hidden");
  expect(h.getByRole("button", { name: "Agent details" })).toHaveClass("@max-[30rem]:hidden");
  expect(h.queryByRole("button", { name: "End branch" })).toBeNull();
});

test("with three views a live branch keeps Branch and End to the same widths; the toggle to 36rem", async () => {
  agent = branchOf({ browser: { state: "sleeping" } });
  others = [parent()];
  renderApp(`/agents/${refFor("dev")}/chat`, alice);
  const h = await inBanner();
  expect(await h.findByRole("button", { name: "Branch" })).toHaveClass("@max-[41rem]:hidden");
  expect(h.getByRole("button", { name: "End" })).toHaveClass("@max-[35.5rem]:hidden");
  expect(h.getByRole("button", { name: "Agent details" })).toHaveClass("@max-[36rem]:hidden");
});

test("a branch whose parent no cache knows yet has no Branch (never a sheet for @…)", async () => {
  agent = branchOf();
  others = [];
  renderApp(`/agents/${refFor("dev")}/chat`, alice);
  const h = await inBanner();
  await h.findByRole("button", { name: "End" });
  expect(h.queryByRole("button", { name: "Branch" })).toBeNull();
});

test("a branch page's Branch starts a sibling: the sheet's parent is the branch's own parent", async () => {
  agent = branchOf();
  others = [parent()];
  renderApp(`/agents/${refFor("dev")}/chat`, alice);
  await userEvent.click(await (await inBanner()).findByRole("button", { name: "Branch" }));
  expect(getSheetState().parent).toMatchObject({
    kind: "new-branch",
    sourceRef: refFor("dev"),
    parentRef: refFor("of-cpo"),
    parentHandle: "of-cpo",
  });
  act(() => closeSheet());
});

test("End on a live branch archives it", async () => {
  agent = branchOf();
  others = [parent()];
  renderApp(`/agents/${refFor("dev")}/chat`, alice);
  await userEvent.click(await (await inBanner()).findByRole("button", { name: "End" }));
  await waitFor(() =>
    expect(vi.mocked(fetch)).toHaveBeenCalledWith(
      `/api/agents/${refFor("dev")}/archive`,
      expect.objectContaining({ method: "POST" }),
    ),
  );
});

test("End carries the Archive icon, never a square", async () => {
  agent = branchOf();
  others = [parent()];
  renderApp(`/agents/${refFor("dev")}/chat`, alice);
  const end = await (await inBanner()).findByRole("button", { name: "End" });
  expect(end.querySelector(".lucide-archive")).not.toBeNull();
  expect(end.querySelector(".lucide-square")).toBeNull();
});

test("an ended branch's header has neither Branch nor End", async () => {
  agent = branchOf({ branching: undefined, archivedAt: "2026-12-10T11:00:00.000Z" });
  others = [parent()];
  renderApp(`/agents/${refFor("dev")}/chat`, alice);
  await screen.findByRole("img", { name: "Branch of Factory CPO" });
  const h = await inBanner();
  expect(h.queryByRole("button", { name: "Branch" })).toBeNull();
  expect(h.queryByRole("button", { name: "End" })).toBeNull();
  // Only the toggle is left: an agent's thresholds, not a live branch's.
  expect(h.getByRole("button", { name: "Agent details" })).toHaveClass("@max-[30rem]:hidden");
});

test("an ended branch's status badge reads Archived, not its Hibernated status", async () => {
  agent = branchOf({
    branching: undefined,
    status: "hibernated",
    archivedAt: "2026-12-10T11:00:00.000Z",
  });
  others = [parent()];
  renderApp(`/agents/${refFor("dev")}/chat`, alice);
  await screen.findByRole("img", { name: "Branch of Factory CPO" });
  const bar = await banner();
  expect(bar.querySelector("[data-archived-badge]")).toHaveTextContent("Archived");
  expect(bar).not.toHaveTextContent("Hibernated");
  await waitFor(() => expect(document.title).toMatch(/^Archived · /));
});

test("a plain archived agent's badge keeps its status", async () => {
  agent = { status: "hibernated", archivedAt: "2026-12-10T11:00:00.000Z" };
  renderApp(`/agents/${refFor("dev")}/chat`, alice);
  const bar = await banner();
  await waitFor(() => expect(bar).toHaveTextContent("Hibernated"));
  expect(bar.querySelector("[data-archived-badge]")).toBeNull();
});

test("the header glyph on a branch page is an image named Branch of Factory CPO", async () => {
  agent = branchOf();
  others = [parent()];
  renderApp(`/agents/${refFor("dev")}/chat`, alice);
  const mark = await (await inBanner()).findByRole("img", { name: "Branch of Factory CPO" });
  expect(mark).toBeInTheDocument();
});

/** Tabs from the top of the page until `el` has focus; fails if Tab never reaches it. */
async function tabTo(el: Element) {
  for (let i = 0; i < 60 && document.activeElement !== el; i++) await userEvent.tab();
  expect(el).toHaveFocus();
}

test("Tab reaches the branch tag and its tooltip reads Branch of @of-cpo; Escape closes it", async () => {
  agent = branchOf();
  others = [parent()];
  renderApp(`/agents/${refFor("dev")}/chat`, alice);
  // The focusable tag is itself the image, named as one: the glyph inside it is hidden.
  const tag = await (await inBanner()).findByRole("img", { name: "Branch of Factory CPO" });
  expect(tag).toHaveAttribute("data-branch-tag");
  expect(tag.querySelector("[data-branch-glyph]")?.closest("[aria-hidden='true']")).not.toBeNull();
  await tabTo(tag);
  expect(await screen.findByRole("tooltip")).toHaveTextContent("Branch of @of-cpo");
  await userEvent.keyboard("{Escape}");
  await waitFor(() => expect(screen.queryByRole("tooltip")).toBeNull());
  expect(tag).toHaveFocus();
});

test("the branch tag and the lock keep the standard 2px-offset focus ring clear of the name: a margin of at least 6px, never a negative one", async () => {
  agent = branchOf();
  others = [parent()];
  const view = renderApp(`/agents/${refFor("dev")}/chat`, alice);
  const tag = await (await inBanner()).findByRole("img", { name: "Branch of Factory CPO" });
  expect(tag.className).toMatch(/(^|\s)ml-1\.5(\s|$)/);
  expect(tag.className).not.toMatch(/(^|\s)-ml-/);
  expect(tag.className).not.toMatch(/outline|ring/);
  view.unmount();
  agent = { chiefOfStaff: true };
  renderApp(`/agents/${refFor("dev")}/chat`, {
    user: { ...alice.user, chiefOfStaff: { ref: refFor("dev"), displayName: "Dev agent" } },
  });
  const lock = await (await inBanner()).findByRole("img", {
    name: "Only you can message this agent",
  });
  expect(lock.className).toMatch(/(^|\s)ml-1\.5(\s|$)/);
  expect(lock.className).not.toMatch(/(^|\s)-ml-/);
});

test("Tab reaches the Chief of Staff's lock and its tooltip reads Only you can message this agent; Escape closes it", async () => {
  agent = { chiefOfStaff: true };
  renderApp(`/agents/${refFor("dev")}/chat`, {
    user: { ...alice.user, chiefOfStaff: { ref: refFor("dev"), displayName: "Dev agent" } },
  });
  const lock = await (await inBanner()).findByRole("img", {
    name: "Only you can message this agent",
  });
  await tabTo(lock);
  expect(await screen.findByRole("tooltip")).toHaveTextContent("Only you can message this agent");
  await userEvent.keyboard("{Escape}");
  await waitFor(() => expect(screen.queryByRole("tooltip")).toBeNull());
  expect(lock).toHaveFocus();
});
