import type { AgentSummary } from "@brownie/shared";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  RouterProvider,
} from "@tanstack/react-router";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, test, vi } from "vitest";
import { AgentMenu } from "@/features/agents/agent-menu";
import { resetRestartLatch, restoreAgent } from "@/features/agents/lifecycle";
import { RestartConfirmHost } from "@/features/agents/restart-confirm";
import { agentsListQueryOptions } from "@/features/session/api";
import { CronsStopLayer, useStopCrons } from "@/features/session/stop-crons";
import { DeleteConfirmHost } from "@/features/sessions/delete-confirm";
import { getSheetState, resetSheets } from "@/features/sheets/sheet-store";
import { type Session, sessionQueryOptions } from "@/lib/session";
import { fakeMatchMedia } from "@/test/fake-match-media";
import { json, mockApi } from "@/test/mock-api";
import { refFor } from "@/test/refs";
import { agentSummary, allCapabilities } from "@/test/session-fixtures";

const notify = vi.hoisted(() => vi.fn());
vi.mock("@/components/ui/toaster", () => ({ notify }));

const originalMatchMedia = window.matchMedia;
afterEach(() => {
  resetRestartLatch();
  window.matchMedia = originalMatchMedia;
  notify.mockReset();
  resetSheets();
  // Radix can leave its modal marks on <body> when a test ends with a dialog closing.
  document.body.style.pointerEvents = "";
  document.body.removeAttribute("data-scroll-locked");
  vi.unstubAllGlobals();
});

const cron = {
  cronId: "c1",
  humanSchedule: "every 5 minutes",
  recurring: true,
  durable: false,
  expiresAt: "2026-11-27T10:00:00.000Z",
};

function Harness({
  agent,
  context,
  onOpenDetails,
  onTerminateStart = () => {},
  onTerminated = () => {},
}: {
  agent: AgentSummary;
  context: "session" | "sidebar" | "list";
  onOpenDetails?: () => void;
  onTerminateStart?: () => void;
  onTerminated?: (a: AgentSummary, ok: boolean) => void;
}) {
  const stop = useStopCrons(agent);
  return (
    <>
      <AgentMenu
        agent={agent}
        context={context}
        stop={stop}
        onOpenDetails={onOpenDetails}
        onTerminateStart={onTerminateStart}
        onTerminated={onTerminated}
      />
      <CronsStopLayer agent={agent} stop={stop} />
      <DeleteConfirmHost />
    </>
  );
}

function setup(
  props: Parameters<typeof Harness>[0],
  selfRef?: string,
  cached?: { live?: AgentSummary[]; ended?: AgentSummary[] },
) {
  const root = createRootRoute({ component: () => <Harness {...props} /> });
  const stub = (path: string) =>
    createRoute({ getParentRoute: () => root, path, component: () => null });
  const router = createRouter({
    routeTree: root.addChildren([
      stub("/tasks"),
      stub("/agents/$ref"),
      stub("/agents/$ref/usage"),
      stub("/agents/$ref/sessions"),
    ]),
    history: createMemoryHistory({ initialEntries: ["/"] }),
  });
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  if (cached?.live) qc.setQueryData(agentsListQueryOptions("exclude").queryKey, cached.live);
  if (cached?.ended) qc.setQueryData(agentsListQueryOptions("only").queryKey, cached.ended);
  if (selfRef)
    qc.setQueryData(sessionQueryOptions.queryKey, { user: { ref: selfRef } } as unknown as Session);
  return {
    router,
    ...render(
      <QueryClientProvider client={qc}>
        <RouterProvider router={router} />
      </QueryClientProvider>,
    ),
  };
}

const openMenu = async (u: ReturnType<typeof userEvent.setup>, name = "Dev agent") => {
  await u.click(await screen.findByRole("button", { name: `Actions for ${name}` }));
  return screen.findByRole("menu");
};
const itemNames = (menu: HTMLElement) =>
  within(menu)
    .getAllByRole("menuitem")
    .map((i) => i.textContent?.replace(/\]$/, "").trim());

/** The menu's items and separators in order ("—" for a separator). */
const layout = (menu: HTMLElement) =>
  [...menu.querySelectorAll('[role="menuitem"], [role="separator"]')].map((el) =>
    el.getAttribute("role") === "separator" ? "—" : el.textContent?.replace(/\]$/, "").trim(),
  );

test.each([
  [
    "session",
    [
      "Configure",
      "—",
      "New task",
      "New schedule",
      "New report",
      "—",
      "Usage",
      "Files",
      "Open tasks",
      "Agent details",
      "Compact…",
      "Restart now",
      "—",
      "Archive…",
    ],
  ],
  [
    "sidebar",
    [
      "Configure",
      "—",
      "New task",
      "New schedule",
      "New report",
      "—",
      "Open session",
      "Usage",
      "Files",
      "Open tasks",
      "Restart now",
      "—",
      "Archive…",
    ],
  ],
  [
    "list",
    [
      "Configure",
      "—",
      "New task",
      "New schedule",
      "New report",
      "—",
      "Usage",
      "Files",
      "Open tasks",
      "Restart now",
      "—",
      "Archive…",
    ],
  ],
] as const)("%s: groups and separators for a live persistent agent", async (context, items) => {
  setup({ agent: agentSummary(), context });
  const menu = await openMenu(userEvent.setup());
  expect(layout(menu)).toEqual(items);
  expect(within(menu).getByRole("menuitem", { name: "Archive…" })).toHaveAttribute(
    "data-variant",
    "destructive",
  );
});

test("a spawned agent's menu has Configure (read-only there) and no Edit; Stop crons… is offered with live crons", async () => {
  setup({
    agent: agentSummary({ kind: "ephemeral", crons: [cron] }),
    context: "session",
  });
  const menu = await openMenu(userEvent.setup());
  const names = itemNames(menu);
  expect(names).not.toContain("Edit");
  expect(names).toContain("Configure");
  expect(within(menu).getByRole("menuitem", { name: "Configure" })).toHaveAttribute(
    "href",
    `/agents/${refFor("dev")}/config`,
  );
  expect(names).toContain("Stop crons…");
});

test("Stop crons… is left out when the agent has no live crons", async () => {
  setup({ agent: agentSummary({ kind: "ephemeral", crons: [] }), context: "session" });
  const menu = await openMenu(userEvent.setup());
  expect(itemNames(menu)).not.toContain("Stop crons…");
});

test("an agent whose harness can't compact shows no compact control", async () => {
  setup({
    agent: agentSummary({
      crons: [cron],
      harnessCapabilities: { ...allCapabilities, compaction: false, crons: false },
    }),
    context: "session",
  });
  const menu = await openMenu(userEvent.setup());
  const names = itemNames(menu);
  expect(names).toContain("Agent details");
  expect(names).not.toContain("Compact…");
  expect(names).not.toContain("Stop crons…");
});

test("a terminated agent offers no Compact or Terminate", async () => {
  setup({
    agent: agentSummary({ kind: "ephemeral", status: "terminated" }),
    context: "session",
  });
  const menu = await openMenu(userEvent.setup());
  const names = itemNames(menu);
  expect(names).not.toContain("Compact…");
  expect(names).not.toContain("Terminate…");
});

test("Agent details calls back", async () => {
  const onOpenDetails = vi.fn();
  setup({ agent: agentSummary(), context: "session", onOpenDetails });
  const u = userEvent.setup();
  await openMenu(u);
  await u.click(screen.getByRole("menuitem", { name: /Agent details/ }));
  expect(onOpenDetails).toHaveBeenCalledOnce();
});

test("Terminate… only for a live spawned agent in the session, crimson with a separator, confirms", async () => {
  const api = mockApi({
    [`POST /api/agents/${refFor("dev")}/terminate`]: () =>
      json({ agent: agentSummary({ kind: "ephemeral", status: "terminated" }) }),
  });
  const onTerminateStart = vi.fn();
  const onTerminated = vi.fn();
  const spawned = agentSummary({ kind: "ephemeral" });
  const view = setup({ agent: spawned, context: "session", onTerminateStart, onTerminated });
  const u = userEvent.setup();
  const menu = await openMenu(u);
  const item = within(menu).getByRole("menuitem", { name: "Terminate…" });
  expect(item).toHaveAttribute("data-variant", "destructive");
  expect(item.previousElementSibling).toHaveAttribute("role", "separator");
  await u.click(item);
  const dlg = await screen.findByRole("alertdialog", { name: "Terminate @dev?" });
  await u.click(within(dlg).getByRole("button", { name: "Terminate @dev" }));
  await vi.waitFor(() => expect(onTerminated).toHaveBeenCalledOnce());
  expect(onTerminateStart).toHaveBeenCalledOnce();
  expect(api.calls.some((c) => c.url === `/api/agents/${refFor("dev")}/terminate`)).toBe(true);
  view.unmount();
});

test("no Terminate… for a persistent agent or from the sidebar", async () => {
  const first = setup({ agent: agentSummary(), context: "session" });
  const u = userEvent.setup();
  expect(itemNames(await openMenu(u))).not.toContain("Terminate…");
  first.unmount();
  setup({ agent: agentSummary({ kind: "ephemeral" }), context: "sidebar" });
  expect(itemNames(await openMenu(u))).not.toContain("Terminate…");
});

test("Stop crons… opens the confirmation with the panel closed", async () => {
  setup({ agent: agentSummary({ crons: [cron] }), context: "session" });
  const u = userEvent.setup();
  await openMenu(u);
  await u.click(screen.getByRole("menuitem", { name: "Stop crons…" }));
  expect(await screen.findByRole("alertdialog", { name: "Stop @dev's crons?" })).toBeVisible();
  expect(screen.queryByRole("dialog", { name: "Crons in this session" })).toBeNull();
});

test("Compact… moves focus into the compact popover", async () => {
  setup({ agent: agentSummary(), context: "session" });
  const u = userEvent.setup();
  await openMenu(u);
  await u.click(screen.getByRole("menuitem", { name: "Compact…" }));
  const input = await screen.findByRole("textbox", { name: "Focus (optional)" });
  await vi.waitFor(() => expect(input).toHaveFocus());
});

test("Escape from the compact popover closes it and returns focus to the ⋯ button, posting nothing", async () => {
  const api = mockApi({});
  setup({ agent: agentSummary(), context: "session" });
  const u = userEvent.setup();
  await openMenu(u);
  await u.click(screen.getByRole("menuitem", { name: "Compact…" }));
  const input = await screen.findByRole("textbox", { name: "Focus (optional)" });
  await vi.waitFor(() => expect(input).toHaveFocus());
  await u.keyboard("{Escape}");
  await vi.waitFor(() =>
    expect(screen.queryByRole("textbox", { name: "Focus (optional)" })).not.toBeInTheDocument(),
  );
  await vi.waitFor(() =>
    expect(screen.getByRole("button", { name: "Actions for Dev agent" })).toHaveFocus(),
  );
  expect(api.calls.filter((c) => c.method === "POST")).toEqual([]);
});

test("a successful Compact returns focus to the ⋯ button", async () => {
  mockApi({
    [`POST /api/agents/${refFor("dev")}/compact`]: () =>
      json(
        { item: { id: "q", kind: "compact", from: "@alice", fromKind: "human", createdAt: "x" } },
        202,
      ),
  });
  setup({ agent: agentSummary(), context: "session" });
  const u = userEvent.setup();
  await openMenu(u);
  await u.click(screen.getByRole("menuitem", { name: "Compact…" }));
  await u.click(await screen.findByRole("button", { name: "Compact" }));
  await vi.waitFor(() => expect(screen.queryByRole("textbox"), "popover still open").toBeNull());
  await vi.waitFor(() =>
    expect(screen.getByRole("button", { name: "Actions for Dev agent" })).toHaveFocus(),
  );
});

test("cancelling Terminate… returns focus to the ⋯ button", async () => {
  setup({ agent: agentSummary({ kind: "ephemeral" }), context: "session" });
  const u = userEvent.setup();
  await openMenu(u);
  await u.click(screen.getByRole("menuitem", { name: "Terminate…" }));
  const dlg = await screen.findByRole("alertdialog", { name: "Terminate @dev?" });
  await u.click(within(dlg).getByRole("button", { name: "Cancel" }));
  await vi.waitFor(() =>
    expect(screen.getByRole("button", { name: "Actions for Dev agent" })).toHaveFocus(),
  );
});

test("cancelling Stop crons… opened from the menu returns focus to the ⋯ button", async () => {
  setup({ agent: agentSummary({ crons: [cron] }), context: "session" });
  const u = userEvent.setup();
  await openMenu(u);
  await u.click(screen.getByRole("menuitem", { name: "Stop crons…" }));
  const dlg = await screen.findByRole("alertdialog", { name: "Stop @dev's crons?" });
  await u.click(within(dlg).getByRole("button", { name: "Cancel" }));
  await vi.waitFor(() =>
    expect(screen.getByRole("button", { name: "Actions for Dev agent" })).toHaveFocus(),
  );
});

const archived = (over: Partial<AgentSummary> = {}) =>
  agentSummary({ archivedAt: "2026-11-19T10:00:00.000Z", status: "hibernated", ...over });

test.each([
  [
    "an archived persistent agent",
    archived(),
    ["Configure", "—", "Usage", "Files", "Open tasks", "—", "Restore"],
  ],
  [
    "a terminated persistent agent",
    agentSummary({ status: "terminated", terminatedAt: "2026-11-19T10:00:00.000Z" }),
    ["Usage", "Files", "Open tasks"],
  ],
  [
    "an ended spawned agent",
    agentSummary({ kind: "ephemeral", status: "terminated" }),
    ["Usage", "Files", "Open tasks"],
  ],
] as const)("list: %s", async (_n, agent, items) => {
  setup({ agent, context: "list" });
  expect(layout(await openMenu(userEvent.setup()))).toEqual(items);
});

test("on main the first item stays Configure", async () => {
  setup({ agent: agentSummary({ sessions: "offered" }), context: "session" });
  expect(itemNames(await openMenu(userEvent.setup()))[0]).toBe("Configure");
});

test("Configure is the first menu item", async () => {
  for (const context of ["session", "sidebar", "list"] as const) {
    setup({ agent: agentSummary({ sessions: "offered" }), context });
    const menu = await openMenu(userEvent.setup());
    expect(itemNames(menu)[0]).toBe("Configure");
    // Then New session…, ahead of the create group.
    expect(layout(menu).slice(0, 5)).toEqual([
      "Configure",
      "New session…",
      "Sessions",
      "—",
      "New task",
    ]);
    cleanup();
  }
});

test("Configure opens the agent's Configuration page", async () => {
  setup({ agent: agentSummary(), context: "list" });
  const menu = await openMenu(userEvent.setup());
  expect(within(menu).getByRole("menuitem", { name: "Configure" })).toHaveAttribute(
    "href",
    `/agents/${refFor("dev")}/config`,
  );
});

test("session: an archived agent's menu offers Restore", async () => {
  setup({ agent: archived(), context: "session" });
  const names = itemNames(await openMenu(userEvent.setup()));
  expect(names).toContain("Restore");
  expect(names).not.toContain("Archive…");
  expect(names).not.toContain("New task");
});

test("New task and New schedule open their sheets prefilled with the agent", async () => {
  setup({ agent: agentSummary(), context: "list" });
  const u = userEvent.setup();
  await openMenu(u);
  await u.click(screen.getByRole("menuitem", { name: "New task" }));
  await vi.waitFor(() =>
    expect(getSheetState().parent).toMatchObject({ kind: "new-task", assignee: refFor("dev") }),
  );
  resetSheets();
  await openMenu(u);
  await u.click(screen.getByRole("menuitem", { name: "New schedule" }));
  await vi.waitFor(() =>
    expect(getSheetState().parent).toMatchObject({ kind: "new-schedule", target: refFor("dev") }),
  );
});

test("New report opens New agent with this agent as the manager", async () => {
  setup({ agent: agentSummary(), context: "list" });
  const u = userEvent.setup();
  await openMenu(u);
  await u.click(screen.getByRole("menuitem", { name: "New report" }));
  await vi.waitFor(() =>
    expect(getSheetState().parent).toMatchObject({ kind: "new-agent", manager: refFor("dev") }),
  );
});

test("a spawned agent's menu has no New report: it can't manage", async () => {
  setup({ agent: agentSummary({ kind: "ephemeral" }), context: "list" });
  const names = itemNames(await openMenu(userEvent.setup()));
  expect(names).not.toContain("New report");
});

test.each(["session", "sidebar", "list"] as const)(
  "%s: one item, Configure, a link to the Configuration page; no Edit, and no sheet opens",
  async (context) => {
    setup({ agent: agentSummary(), context });
    const u = userEvent.setup();
    const menu = await openMenu(u);
    const names = itemNames(menu);
    expect(names).not.toContain("Edit");
    expect(names.filter((n) => n === "Configure")).toHaveLength(1);
    expect(within(menu).getByRole("menuitem", { name: "Configure" })).toHaveAttribute(
      "href",
      `/agents/${refFor("dev")}/config`,
    );
    expect(getSheetState().parent).toBeUndefined();
  },
);

test.each(["session", "sidebar", "list"] as const)(
  "%s: a Chief of Staff's menu offers no Archive (spec §3.2) and no New report (it manages no agents)",
  async (context) => {
    setup({ agent: agentSummary({ chiefOfStaff: true }), context });
    const names = itemNames(await openMenu(userEvent.setup()));
    expect(names).not.toContain("Archive…");
    expect(names).not.toContain("New report");
    expect(names).toContain("New task");
  },
);

test("Archive… archives at once (no confirmation, as before) and toasts with an Undo that restores", async () => {
  const api = mockApi({
    [`POST /api/agents/${refFor("dev")}/archive`]: () => json({ agent: archived() }),
    [`POST /api/agents/${refFor("dev")}/unarchive`]: () => json({ agent: agentSummary() }),
  });
  setup({ agent: agentSummary(), context: "sidebar" });
  const u = userEvent.setup();
  await openMenu(u);
  await u.click(screen.getByRole("menuitem", { name: "Archive…" }));
  expect(screen.queryByRole("alertdialog")).toBeNull();
  await vi.waitFor(() => expect(notify).toHaveBeenCalledOnce());
  const n = notify.mock.calls[0]?.[0];
  expect(n.text).toBe("Archived @dev.");
  expect(api.calls.filter((c) => c.method === "POST").map((c) => c.url)).toEqual([
    `/api/agents/${refFor("dev")}/archive`,
  ]);
  await n.undo();
  expect(api.calls.some((c) => c.url === `/api/agents/${refFor("dev")}/unarchive`)).toBe(true);
});

test.each([
  ["a manager", "@a and @b report to this agent. Change their manager first.", ["a", "b"]],
  [
    "live spawned agents",
    "@dev has live spawned agents: @dev-ab12. Terminate them first.",
    ["dev-ab12"],
  ],
])(
  "a failed archive (%s) toasts the server's message, naming the agent",
  async (_name, message, reports) => {
    mockApi({
      [`POST /api/agents/${refFor("dev")}/archive`]: () =>
        json({ error: { code: "has_reports", message, reports } }, 409),
    });
    setup({ agent: agentSummary(), context: "list" });
    const u = userEvent.setup();
    await openMenu(u);
    await u.click(screen.getByRole("menuitem", { name: "Archive…" }));
    await vi.waitFor(() =>
      expect(notify).toHaveBeenCalledWith({ text: `Couldn't archive @dev: ${message}` }),
    );
  },
);

test("a network failure on archive says the server can't be reached", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => {
      throw new TypeError("Failed to fetch");
    }),
  );
  setup({ agent: agentSummary(), context: "list" });
  const u = userEvent.setup();
  await openMenu(u);
  await u.click(screen.getByRole("menuitem", { name: "Archive…" }));
  await vi.waitFor(() =>
    expect(notify).toHaveBeenCalledWith({ text: "Couldn't archive @dev: can't reach the server." }),
  );
});

test("Restore in an archived agent's menu toasts Restored @handle.", async () => {
  const api = mockApi({
    [`POST /api/agents/${refFor("dev")}/unarchive`]: () => json({ agent: agentSummary() }),
    [`GET /api/agents/${refFor("dev")}`]: () =>
      json({
        agent: agentSummary(),
        queue: [],
        lastSeq: 0,
      }),
  });
  setup({ agent: archived(), context: "list" });
  const u = userEvent.setup();
  await openMenu(u);
  await u.click(screen.getByRole("menuitem", { name: "Restore" }));
  await vi.waitFor(() => expect(notify).toHaveBeenCalledWith({ text: "Restored @dev." }));
  expect(api.calls.some((c) => c.url === `/api/agents/${refFor("dev")}/unarchive`)).toBe(true);
});

test("the menu has no Reset persona, for a live or an archived agent", async () => {
  setup({ agent: archived(), context: "list" });
  expect(itemNames(await openMenu(userEvent.setup()))).not.toContain("Reset persona…");
  cleanup();
  setup({ agent: agentSummary(), context: "session" });
  expect(itemNames(await openMenu(userEvent.setup()))).not.toContain("Reset persona…");
});

test("a restore made while another is in flight reports that restore's outcome, not a success", async () => {
  let release: () => void = () => {};
  const api = mockApi({
    [`POST /api/agents/${refFor("dev")}/unarchive`]: () =>
      new Promise<Response>((r) => {
        release = () =>
          r(
            json({ error: { code: "manager_archived", message: "Its manager is archived." } }, 409),
          );
      }),
  });
  const qc = new QueryClient();
  const fromMenu = restoreAgent({ ref: refFor("dev"), handle: "dev" }, qc);
  const inline = restoreAgent({ ref: refFor("dev"), handle: "dev" }, qc, { inline: true });
  await vi.waitFor(() => expect(api.calls).toHaveLength(1));
  release();
  expect(await inline).toBe("Couldn't restore @dev: Its manager is archived.");
  expect(await fromMenu).toBe("Couldn't restore @dev: Its manager is archived.");
  expect(api.calls.filter((c) => c.url === `/api/agents/${refFor("dev")}/unarchive`)).toHaveLength(
    1,
  );
});

test("a second Archive while the first is in flight sends one request", async () => {
  let release: () => void = () => {};
  const api = mockApi({
    [`POST /api/agents/${refFor("dev")}/archive`]: () =>
      new Promise<Response>((r) => {
        release = () => r(json({ agent: archived() }));
      }),
  });
  setup({ agent: agentSummary(), context: "list" });
  const u = userEvent.setup();
  await openMenu(u);
  await u.click(screen.getByRole("menuitem", { name: "Archive…" }));
  await openMenu(u);
  await u.click(screen.getByRole("menuitem", { name: "Archive…" }));
  release();
  await vi.waitFor(() => expect(notify).toHaveBeenCalledOnce());
  expect(api.calls.filter((c) => c.url === `/api/agents/${refFor("dev")}/archive`)).toHaveLength(1);
});

test("Restore mentions pending messages when the agent has some", async () => {
  mockApi({
    [`POST /api/agents/${refFor("dev")}/unarchive`]: () => json({ agent: agentSummary() }),
    [`GET /api/agents/${refFor("dev")}`]: () =>
      json({
        agent: agentSummary(),
        queue: [
          {
            id: "q1",
            kind: "message",
            body: "hi",
            from: "@alice",
            fromKind: "human",
            createdAt: "x",
          },
        ],
        lastSeq: 0,
      }),
  });
  setup({ agent: archived(), context: "session" });
  const u = userEvent.setup();
  await openMenu(u);
  await u.click(screen.getByRole("menuitem", { name: "Restore" }));
  await vi.waitFor(() =>
    expect(notify).toHaveBeenCalledWith({
      text: "Restored @dev. Pending messages are sent with the next message.",
    }),
  );
});

// Phones (below 48rem): the same menu as a bottom drawer titled with the agent's name (U4 §11.1).
const tap = (el: Element) => {
  fireEvent.pointerDown(el, { button: 0, pointerType: "touch" });
  fireEvent.click(el);
};
/** Vaul animates the drawer out with a keyframe jsdom never runs: end it, so the content unmounts. */
const endExit = (content: Element) => {
  const end = new Event("animationend", { bubbles: true });
  Object.defineProperty(end, "animationName", { value: getComputedStyle(content).animationName });
  act(() => {
    content.dispatchEvent(end);
  });
};
const openDrawer = async (name = "Dev agent") => {
  tap(await screen.findByRole("button", { name: `Actions for ${name}` }));
  return screen.findByRole("dialog", { name });
};

test("phone: the menu is a drawer titled with the agent's name, its groups split by rules", async () => {
  fakeMatchMedia.install(true, { coarse: true });
  setup({ agent: agentSummary(), context: "session" });
  const drawer = await openDrawer();
  expect(screen.queryByRole("menu")).toBeNull();
  for (const name of ["New task", "Compact…", "Archive…"])
    expect(within(drawer).getByRole("button", { name })).toBeInTheDocument();
  expect(within(drawer).getByRole("link", { name: "Usage" })).toBeInTheDocument();
  expect(within(drawer).getByRole("link", { name: "Configure" })).toBeInTheDocument();
  expect(within(drawer).queryByRole("button", { name: "Edit" })).toBeNull();
  expect(within(drawer).getAllByRole("separator").length).toBeGreaterThanOrEqual(2);
  // The ] shortcut means nothing on a phone.
  expect(within(drawer).getByRole("button", { name: "Agent details" })).toHaveTextContent(
    /^Agent details$/,
  );
});

test("phone: New task closes the drawer instantly, then opens its sheet prefilled", async () => {
  fakeMatchMedia.install(true, { coarse: true });
  setup({ agent: agentSummary(), context: "list" });
  const drawer = await openDrawer();
  const content = drawer.closest("[data-slot=drawer-content]") ?? drawer;
  fireEvent.click(within(drawer).getByRole("button", { name: "New task" }));
  expect(content).toHaveAttribute("data-instant");
  endExit(content);
  await vi.waitFor(() =>
    expect(getSheetState().parent).toMatchObject({ kind: "new-task", assignee: refFor("dev") }),
  );
});

test("phone: Restore opens no overlay, so the drawer closes normally", async () => {
  mockApi({
    [`POST /api/agents/${refFor("dev")}/unarchive`]: () => json({ agent: agentSummary() }),
  });
  fakeMatchMedia.install(true, { coarse: true });
  setup({ agent: archived(), context: "session" });
  const drawer = await openDrawer();
  const content = drawer.closest("[data-slot=drawer-content]") ?? drawer;
  fireEvent.click(within(drawer).getByRole("button", { name: "Restore" }));
  expect(content).not.toHaveAttribute("data-instant");
});

test("phone: Compact… hands focus to the compact popover once the drawer has gone", async () => {
  fakeMatchMedia.install(true, { coarse: true });
  setup({ agent: agentSummary(), context: "session" });
  const drawer = await openDrawer();
  const content = drawer.closest("[data-slot=drawer-content]") ?? drawer;
  fireEvent.click(within(drawer).getByRole("button", { name: "Compact…" }));
  expect(content).toHaveAttribute("data-instant");
  endExit(content);
  const input = await screen.findByRole("textbox", { name: "Focus (optional)" });
  await vi.waitFor(() => expect(input).toHaveFocus());
});

test("phone: closing the drawer with Cancel returns focus to the ⋯", async () => {
  fakeMatchMedia.install(true, { coarse: true });
  setup({ agent: agentSummary(), context: "session" });
  const trigger = await screen.findByRole("button", { name: "Actions for Dev agent" });
  trigger.focus();
  const drawer = await openDrawer();
  const content = drawer.closest("[data-slot=drawer-content]") ?? drawer;
  fireEvent.click(within(drawer).getByRole("button", { name: "Cancel" }));
  endExit(content);
  await vi.waitFor(() => expect(document.querySelector("[data-slot=drawer-content]")).toBeNull());
  await vi.waitFor(() => expect(trigger).toHaveFocus());
});

test("desktop: an item that opens an overlay closes the dropdown instantly; a link doesn't", async () => {
  setup({ agent: agentSummary(), context: "list" });
  const u = userEvent.setup();
  let menu = await openMenu(u);
  await u.click(within(menu).getByRole("menuitem", { name: "New task" }));
  expect(menu).toHaveAttribute("data-instant");
  resetSheets();
  await vi.waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
  menu = await openMenu(u);
  fireEvent.click(within(menu).getByRole("menuitem", { name: "Open tasks" }));
  expect(menu).not.toHaveAttribute("data-instant");
});

test.each([
  ["Terminate…", agentSummary({ kind: "ephemeral" }), "Terminate @dev?"],
  ["Stop crons…", agentSummary({ crons: [cron] }), "Stop @dev's crons?"],
] as const)(
  "phone: %s leaves focus in its confirmation once the drawer has gone",
  async (item, agent, name) => {
    fakeMatchMedia.install(true, { coarse: true });
    setup({ agent, context: "session" });
    const trigger = await screen.findByRole("button", { name: "Actions for Dev agent" });
    trigger.focus();
    const drawer = await openDrawer();
    const content = drawer.closest("[data-slot=drawer-content]") ?? drawer;
    fireEvent.click(within(drawer).getByRole("button", { name: item }));
    const dlg = await screen.findByRole("alertdialog", { name });
    // The drawer's close must not pull focus back to ⋯ under the confirmation (it would flicker on a
    // device; jsdom's focus trap hides it, so watch the call).
    const refocus = vi.spyOn(trigger, "focus");
    await vi.waitFor(() => expect(dlg.contains(document.activeElement)).toBe(true));
    endExit(content);
    await vi.waitFor(() => expect(content.isConnected).toBe(false));
    await act(async () => {
      await new Promise((r) => setTimeout(r, 20));
    });
    expect(dlg.contains(document.activeElement)).toBe(true);
    expect(refocus).not.toHaveBeenCalled();
  },
);

test.each([
  ["idle", { status: "idle" as const }, true],
  ["working", { status: "working" as const }, true],
  ["a spawned running agent", { kind: "ephemeral" as const, status: "idle" as const }, true],
  ["hibernated", { status: "hibernated" as const }, false],
  ["errored", { status: "errored" as const, errorKind: "crash" as const }, false],
])("Restart now is offered for %s", async (_name, over, offered) => {
  setup({ agent: agentSummary(over), context: "session" });
  const menu = await openMenu(userEvent.setup());
  expect(within(menu).queryByRole("menuitem", { name: "Restart now" }) !== null).toBe(offered);
});

const heldTakeover = {
  by: "<@orref01>",
  name: "Or Levi",
  since: "2026-12-03T10:00:00.000Z",
  paused: true,
} as unknown as AgentSummary["takeover"];

test("a taken-over agent's Restart now is held with the reason", async () => {
  const takeover = heldTakeover;
  setup({ agent: agentSummary({ status: "paused", takeover }), context: "session" });
  const menu = await openMenu(userEvent.setup());
  const item = within(menu).getByRole("menuitem", { name: /^Restart now/ });
  expect(item).toHaveAttribute("aria-disabled", "true");
  expect(item).toHaveTextContent("Or Levi has its browser");
});

test("a held Restart now makes no request on click or Enter", async () => {
  const api = mockApi({});
  setup({ agent: agentSummary({ status: "paused", takeover: heldTakeover }), context: "session" });
  const u = userEvent.setup();
  const menu = await openMenu(u);
  const item = within(menu).getByRole("menuitem", { name: /^Restart now/ });
  await u.click(item);
  item.focus();
  await u.keyboard("{Enter}");
  expect(api.calls.filter((c) => c.url.endsWith("/restart"))).toEqual([]);
});

test("the driver's own held Restart now says you have its browser", async () => {
  setup(
    { agent: agentSummary({ status: "paused", takeover: heldTakeover }), context: "session" },
    "orref01",
  );
  const menu = await openMenu(userEvent.setup());
  expect(within(menu).getByRole("menuitem", { name: /^Restart now/ })).toHaveTextContent(
    "you have its browser",
  );
});

test("Restart now stays enabled for a running agent nobody has taken over", async () => {
  setup({ agent: agentSummary({ status: "idle", takeover: null }), context: "session" });
  const menu = await openMenu(userEvent.setup());
  const item = within(menu).getByRole("menuitem", { name: "Restart now" });
  expect(item).not.toHaveAttribute("aria-disabled");
});

test("Restart now posts without force and toasts the outcome", async () => {
  const api = mockApi({
    [`POST /api/agents/${refFor("dev")}/restart`]: () => json({ status: "restarted_idle" }, 202),
  });
  setup({ agent: agentSummary(), context: "session" });
  const u = userEvent.setup();
  await openMenu(u);
  await u.click(screen.getByRole("menuitem", { name: "Restart now" }));
  await vi.waitFor(() =>
    expect(notify).toHaveBeenCalledWith({
      text: "@dev restarted; its next start uses the latest config.",
    }),
  );
  expect(api.calls.find((c) => c.url === `/api/agents/${refFor("dev")}/restart`)?.body).toEqual({});
});

test("a 409 lost_work that arrives after the menu unmounted still opens the confirm for that agent", async () => {
  let release: (r: Response) => void = () => {};
  mockApi({
    [`POST /api/agents/${refFor("dev")}/restart`]: () =>
      new Promise<Response>((r) => (release = r)),
  });
  const view = setup({ agent: agentSummary(), context: "session" });
  const u = userEvent.setup();
  await openMenu(u);
  await u.click(screen.getByRole("menuitem", { name: "Restart now" }));
  view.unmount();
  render(<RestartConfirmHost />);
  await act(async () =>
    release(
      json(
        { error: { code: "lost_work", message: "x", data: { tasks: ["pnpm test"], crons: [] } } },
        409,
      ),
    ),
  );
  expect(await screen.findByRole("alertdialog", { name: "Restart @dev now?" })).toBeInTheDocument();
});

test("a 409 lost_work that arrives after the menu moved to another agent still targets the original handle", async () => {
  let release: (r: Response) => void = () => {};
  const api = mockApi({
    [`POST /api/agents/${refFor("dev")}/restart`]: (body) =>
      (body as { force?: boolean })?.force
        ? json({ status: "restarting" }, 202)
        : new Promise<Response>((r) => (release = r)),
  });
  const view = setup({ agent: agentSummary(), context: "session" });
  const u = userEvent.setup();
  await openMenu(u);
  await u.click(screen.getByRole("menuitem", { name: "Restart now" }));
  // The menu's agent changes while the request is out.
  view.unmount();
  setup({ agent: agentSummary({ handle: "ops", displayName: "Ops agent" }), context: "session" });
  render(<RestartConfirmHost />);
  await act(async () =>
    release(
      json(
        { error: { code: "lost_work", message: "x", data: { tasks: ["pnpm test"], crons: [] } } },
        409,
      ),
    ),
  );
  expect(await screen.findByRole("alertdialog", { name: "Restart @dev now?" })).toBeInTheDocument();
  await u.click(screen.getByRole("button", { name: "Restart anyway" }));
  await vi.waitFor(() =>
    expect(
      api.calls.some(
        (c) =>
          c.method === "POST" &&
          c.url === `/api/agents/${refFor("dev")}/restart` &&
          (c.body as { force?: boolean })?.force,
      ),
    ).toBe(true),
  );
  expect(api.calls.some((c) => c.url === `/api/agents/${refFor("ops")}/restart`)).toBe(false);
});

test("the menu's Files item opens the agent's Files page", async () => {
  setup({ agent: agentSummary(), context: "list" });
  const menu = await openMenu(userEvent.setup());
  expect(within(menu).getByRole("menuitem", { name: "Files" })).toHaveAttribute(
    "href",
    `/agents/${refFor("dev")}/files`,
  );
});

const sessionSummary = (over: Partial<AgentSummary> = {}) =>
  agentSummary({
    kind: "session",
    sessions: "offered",
    session: {
      name: "pricing",
      firstLine: "look at pricing",
      parentRef: refFor("of-cpo"),
      startedAt: "2026-12-10T10:00:00.000Z",
      parentArchived: false,
    },
    ...over,
  });

const cpo = () =>
  agentSummary({ ref: refFor("of-cpo"), handle: "of-cpo", displayName: "Factory CPO" });

test("a session's New session… is a sibling: the parent is the session's own, named by the live or the ended list", async () => {
  for (const cached of [{ live: [cpo()] }, { ended: [cpo()] }]) {
    setup({ agent: sessionSummary(), context: "session" }, undefined, cached);
    const u = userEvent.setup();
    await u.click(within(await openMenu(u)).getByRole("menuitem", { name: /New session…/ }));
    await waitFor(() =>
      expect(getSheetState().parent).toMatchObject({
        kind: "new-session",
        sourceRef: refFor("dev"),
        parentRef: refFor("of-cpo"),
        parentHandle: "of-cpo",
      }),
    );
    act(() => resetSheets());
    cleanup();
  }
});

test("a session whose parent is in neither list has no New session… (never the session's own handle)", async () => {
  setup({ agent: sessionSummary(), context: "session" });
  const menu = await openMenu(userEvent.setup());
  expect(itemNames(menu)).not.toContain("New session…");
  expect(itemNames(menu)).toContain("End session");
});

test("an archived agent's menu has no New session… even when sessions says offered", async () => {
  setup({
    agent: agentSummary({ sessions: "offered", archivedAt: "2026-12-10T11:00:00.000Z" }),
    context: "session",
  });
  expect(itemNames(await openMenu(userEvent.setup()))).not.toContain("New session…");
});

test("a persistent agent's menu has New session… right after Configure; it opens the sheet", async () => {
  setup({ agent: agentSummary({ sessions: "offered" }), context: "session" });
  const u = userEvent.setup();
  const menu = await openMenu(u);
  expect(layout(menu).slice(0, 5)).toEqual([
    "Configure",
    "New session…",
    "Sessions",
    "—",
    "New task",
  ]);
  await u.click(within(menu).getByRole("menuitem", { name: "New session…" }));
  await waitFor(() =>
    expect(getSheetState().parent).toMatchObject({
      kind: "new-session",
      sourceRef: refFor("dev"),
      parentRef: refFor("dev"),
    }),
  );
});

test("an unavailable Session is a disabled New session… item naming the reason", async () => {
  setup({ agent: agentSummary({ sessions: "unavailable" }), context: "session" });
  const menu = await openMenu(userEvent.setup());
  const item = within(menu).getByRole("menuitem", { name: /New session…/ });
  expect(item).toHaveAttribute("aria-disabled", "true");
  expect(item).toHaveTextContent("New sessions aren't available for this agent yet.");
  // Under the label, its own line: the label never shares a row with it (a phone's sheet squeezed it into a column).
  const reason = item.querySelector("[data-menu-reason]") as HTMLElement;
  expect(reason).toHaveTextContent(/^New sessions aren't available for this agent yet\.$/);
  expect(reason.parentElement).toHaveClass("flex-col");
  expect(reason.previousElementSibling).toHaveTextContent(/^New session…$/);
  expect(reason.previousElementSibling).toHaveClass("whitespace-nowrap");
});

test("phone: the disabled New session… keeps its reason under the label on the action sheet", async () => {
  fakeMatchMedia.install(true, { coarse: true });
  setup({ agent: agentSummary({ sessions: "unavailable" }), context: "session" });
  const drawer = await openDrawer();
  const item = within(drawer).getByRole("button", { name: /^New session…/ });
  expect(item).toHaveAttribute("aria-disabled", "true");
  const reason = item.querySelector("[data-menu-reason]") as HTMLElement;
  expect(reason.parentElement).toHaveClass("flex-col");
  expect(reason.previousElementSibling).toHaveTextContent(/^New session…$/);
});

test("a session's menu has Configure (main's), New session… and End session, and no Archive… or New report", async () => {
  setup({ agent: sessionSummary(), context: "session" }, undefined, { live: [cpo()] });
  const menu = await openMenu(userEvent.setup());
  const names = itemNames(menu);
  expect(names.slice(0, 2)).toEqual(["Configure @of-cpo", "New session…"]);
  expect(within(menu).getByRole("menuitem", { name: "Configure @of-cpo" })).toHaveAttribute(
    "href",
    `/agents/${refFor("of-cpo")}/config`,
  );
  expect(names).toContain("End session");
  expect(names).not.toContain("Archive…");
  expect(names).not.toContain("New report");
  expect(names).toContain("New task");
});

test("Sessions is in the menu on main and on a session, opens the Sessions page, and isn't on a Chief of Staff or a spawned agent", async () => {
  // On main: right after New session…, to its own page.
  const main = setup({ agent: agentSummary({ sessions: "offered" }), context: "session" });
  const u = userEvent.setup();
  let menu = await openMenu(u);
  expect(layout(menu).slice(0, 5)).toEqual([
    "Configure",
    "New session…",
    "Sessions",
    "—",
    "New task",
  ]);
  const onMain = within(menu).getByRole("menuitem", { name: "Sessions" });
  expect(onMain).toHaveAttribute("href", `/agents/${refFor("dev")}/sessions`);
  await u.click(onMain);
  await waitFor(() =>
    expect(main.router.state.location.pathname).toBe(`/agents/${refFor("dev")}/sessions`),
  );
  cleanup();

  // On a session: its main's page, not the session's own.
  const sess = setup({ agent: sessionSummary(), context: "session" }, undefined, {
    live: [cpo()],
  });
  menu = await openMenu(u);
  expect(layout(menu).slice(0, 3)).toEqual(["Configure @of-cpo", "New session…", "Sessions"]);
  await u.click(within(menu).getByRole("menuitem", { name: "Sessions" }));
  await waitFor(() =>
    expect(sess.router.state.location.pathname).toBe(`/agents/${refFor("of-cpo")}/sessions`),
  );
  cleanup();

  // Neither a Chief of Staff nor a spawned agent is offered sessions (the server draws no `sessions` for them).
  for (const agent of [agentSummary({ chiefOfStaff: true }), agentSummary({ kind: "ephemeral" })]) {
    setup({ agent, context: "session" });
    expect(itemNames(await openMenu(userEvent.setup()))).not.toContain("Sessions");
    cleanup();
  }
});

test("an ended session's menu has Restore and no End session or Session", async () => {
  setup({
    agent: sessionSummary({ sessions: undefined, archivedAt: "2026-12-10T11:00:00.000Z" }),
    context: "session",
  });
  const menu = await openMenu(userEvent.setup());
  const names = itemNames(menu);
  expect(names).toContain("Restore");
  expect(names).not.toContain("End session");
  expect(names).not.toContain("New session…");
});

test("an ended session of an archived parent whose handle is unknown keeps Restore disabled, with a generic reason", async () => {
  setup({
    agent: sessionSummary({
      sessions: undefined,
      archivedAt: "2026-12-10T11:00:00.000Z",
      reportsTo: undefined,
      session: {
        name: "pricing",
        firstLine: "",
        parentRef: refFor("of-cpo"),
        startedAt: "2026-12-10T10:00:00.000Z",
        parentArchived: true,
      },
    }),
    context: "list",
  });
  const menu = await openMenu(userEvent.setup());
  const item = within(menu).getByRole("menuitem", { name: /^Restore/ });
  expect(item).toHaveAttribute("aria-disabled", "true");
  expect(item).toHaveTextContent("Restore its parent first.");
});

test("Delete is in the menu of an archived session only", async () => {
  const archivedAt = "2026-12-10T11:00:00.000Z";
  const check = async (agent: AgentSummary, context: "session" | "list", has: boolean) => {
    setup({ agent, context });
    const names = itemNames(await openMenu(userEvent.setup()));
    expect(names.includes("Delete session…")).toBe(has);
    cleanup();
  };
  await check(sessionSummary({ sessions: undefined, archivedAt }), "session", true);
  await check(sessionSummary({ sessions: undefined, archivedAt }), "list", true);
  await check(sessionSummary(), "session", false);
  await check(agentSummary({ archivedAt }), "session", false);
  await check(agentSummary(), "session", false);
});

test("Delete session… opens the Delete pricing? confirm", async () => {
  setup({
    agent: sessionSummary({ sessions: undefined, archivedAt: "2026-12-10T11:00:00.000Z" }),
    context: "session",
  });
  const u = userEvent.setup();
  await u.click(within(await openMenu(u)).getByRole("menuitem", { name: "Delete session…" }));
  expect(await screen.findByRole("alertdialog", { name: "Delete pricing?" })).toBeInTheDocument();
});
