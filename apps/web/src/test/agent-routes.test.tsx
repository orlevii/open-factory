import type { AgentSummary } from "@open-factory/shared";
import { mentionOf } from "@open-factory/shared/mentions";
import { act, screen, waitFor, within } from "@testing-library/react";
import type { ComponentProps } from "react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { readViewPosition, writeViewPosition } from "@/features/agents/view-memory";
import { FakeWs, lastWs, stubViewportGlobals } from "@/features/viewport/testing/fake-ws";
import { refFor } from "@/test/refs";
import { alice, renderApp } from "@/test/render-app";
import { agentSummary, conversation, detail, se } from "@/test/session-fixtures";

vi.mock("@/lib/auth-client", () => ({ authClient: { getSession: vi.fn() } }));
const ws = vi.hoisted(() => ({
  frame: (_m: unknown) => {},
  open: () => {},
}));
vi.mock("@/lib/ws", () => ({
  connectWs: (o: {
    onStatus?: (s: string) => void;
    onOpen?: () => void;
    onMessage?: (m: unknown) => void;
  }) => {
    ws.frame = (m) => o.onMessage?.(m);
    ws.open = () => o.onOpen?.();
    setTimeout(() => {
      o.onStatus?.("open");
      o.onOpen?.();
    }, 0);
    return { close() {}, status: () => "open", send: () => true };
  },
}));
// The header is one memoized component: its renders and mounts are the page header's.
const header = vi.hoisted(() => ({ renders: 0, mounts: 0 }));
vi.mock("@/components/page-header", async (orig) => {
  const m = await orig<typeof import("@/components/page-header")>();
  const { createElement, useEffect } = await import("react");
  return {
    ...m,
    PageHeader: (p: ComponentProps<typeof m.PageHeader>) => {
      header.renders++;
      // biome-ignore lint/correctness/useExhaustiveDependencies: counts mounts only
      useEffect(() => {
        header.mounts++;
      }, []);
      return createElement(m.PageHeader, p);
    },
  };
});

const json = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json" } });
const emptyChat = { entries: [], nextCursor: null, newerCursor: null, working: null };
let chatRequests: string[];
let over: Partial<AgentSummary>;
beforeEach(() => {
  chatRequests = [];
  over = {};
  header.renders = 0;
  header.mounts = 0;
  const routes: Record<string, () => Response> = {
    [`/api/agents/${refFor("dev")}`]: () => json(detail(over)),
    [`/api/agents/${refFor("dev")}/events?`]: () => json(conversation()),
    "/api/agents?": () =>
      json({ agents: [agentSummary(over)], more: false, running: { count: 0 } }),
  };
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) => {
      if (url.startsWith(`/api/agents/${refFor("dev")}/chat`)) {
        chatRequests.push(url);
        return json(emptyChat);
      }
      const key = Object.keys(routes)
        .filter((k) => url === k || (k.endsWith("?") && url.startsWith(k)))
        .sort((a, b) => b.length - a.length)[0];
      return key ? (routes[key]?.() ?? json({}, 500)) : json({ error: { code: "not_found" } }, 404);
    }),
  );
});
afterEach(() => vi.unstubAllGlobals());

const toSession = (router: ReturnType<typeof renderApp>["router"], search = {}) =>
  act(() =>
    router.navigate({ to: "/agents/$ref/session", params: { ref: refFor("dev") }, search }),
  );
const toChat = (router: ReturnType<typeof renderApp>["router"]) =>
  act(() => router.navigate({ to: "/agents/$ref/chat", params: { ref: refFor("dev") } }));

test("/agents/ada opens as its chat, replacing the history entry", async () => {
  const { router } = renderApp(`/agents/${refFor("dev")}`, alice);
  await waitFor(() => expect(router.state.location.pathname).toBe(`/agents/${refFor("dev")}/chat`));
  expect(router.history.canGoBack()).toBe(false);
  expect(await screen.findByRole("heading", { level: 1, name: "Dev agent" })).toBeInTheDocument();
});

test("an agent's chat route is addressed by its ref, and the sidebar links to that ref", async () => {
  renderApp(`/agents/${refFor("dev")}/chat`, alice);
  expect(await screen.findByRole("heading", { level: 1, name: "Dev agent" })).toBeInTheDocument();
  await waitFor(() =>
    expect(document.querySelector(`[data-agent-row="${refFor("dev")}"]`)).toHaveAttribute(
      "href",
      `/agents/${refFor("dev")}/chat`,
    ),
  );
});

test("an unknown ref shows 'No agent at this link.'", async () => {
  const unknown = refFor("nobody");
  const fetchMock = vi.mocked(fetch);
  const answer = fetchMock.getMockImplementation() as (url: string) => Promise<Response>;
  fetchMock.mockImplementation(async (url) =>
    String(url).startsWith(`/api/agents/${unknown}`)
      ? json({ error: { code: "agent_not_found", message: "No agent at this ref" } }, 404)
      : answer(String(url)),
  );
  renderApp(`/agents/${unknown}/chat`, alice);
  expect(await screen.findByText("No agent at this link.")).toBeInTheDocument();
});

test("the tab title names the view: Chat and Session, status prefix kept", async () => {
  const { router } = renderApp(`/agents/${refFor("dev")}/chat`, alice);
  await waitFor(() => expect(document.title).toBe("Idle · Dev agent · Chat · Open Factory"));
  await toSession(router);
  await waitFor(() => expect(document.title).toBe("Idle · Dev agent · Session · Open Factory"));
});

test("the Browser view is a route: its tab title names it and the sidebar row stays active", async () => {
  renderApp(`/agents/${refFor("dev")}/browser`, alice);
  await waitFor(() => expect(document.title).toBe("Idle · Dev agent · Browser · Open Factory"));
  await waitFor(() =>
    expect(document.querySelector(`[data-agent-row="${refFor("dev")}"]`)).toHaveAttribute(
      "aria-current",
      "page",
    ),
  );
});

test("the empty state reads <agent> hasn't shared a browser and offers no Take over", async () => {
  renderApp(`/agents/${refFor("dev")}/browser`, alice);
  expect(await screen.findByText("Dev agent hasn't shared a browser")).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Take over" })).toBeNull();
});

test("without a viewport the header keeps the binary Chat ↔ Session switch", async () => {
  const banner = () => screen.getByRole("banner");
  renderApp(`/agents/${refFor("dev")}/chat`, alice);
  // Without a viewport: the binary switch to the Session, and no Browser link.
  await waitFor(() =>
    expect(within(banner()).getByRole("link", { name: "Session" })).toBeInTheDocument(),
  );
  expect(within(banner()).queryByRole("link", { name: "Browser" })).toBeNull();
  expect(within(banner()).queryByRole("link", { name: "Chat" })).toBeNull();
});

test("three views show only with a viewport: Chat, Session and Browser, the current one marked", async () => {
  vi.stubGlobal(
    "WebSocket",
    class {
      readyState = 0;
      send() {}
      close() {}
    },
  );
  over = { viewport: { kind: "agent-browser" } };
  const banner = () => screen.getByRole("banner");
  const { router } = renderApp(`/agents/${refFor("dev")}/chat`, alice);
  const views = await waitFor(() => within(banner()).getByRole("navigation", { name: "Views" }));
  const links = within(views).getAllByRole("link");
  expect(links.map((l) => l.textContent)).toEqual(["Chat", "Session", "Browser"]);
  expect(within(views).getByRole("link", { name: "Chat" })).toHaveAttribute("aria-current", "page");
  await act(() => router.navigate({ to: "/agents/$ref/browser", params: { ref: refFor("dev") } }));
  await waitFor(() =>
    expect(within(views).getByRole("link", { name: "Browser" })).toHaveAttribute(
      "aria-current",
      "page",
    ),
  );
  expect(within(views).getByRole("link", { name: "Chat" })).not.toHaveAttribute("aria-current");
});

test("driving outside the Browser view, the header reads You have the browser · Return beside the short badge", async () => {
  stubViewportGlobals();
  over = {
    viewport: { kind: "agent-browser" },
    status: "paused",
    takeover: {
      by: mentionOf(alice.user.ref),
      name: alice.user.name,
      since: new Date().toISOString(),
      phase: "held",
    },
  };
  const banner = () => screen.getByRole("banner");
  const { router } = renderApp(`/agents/${refFor("dev")}/browser`, alice);
  await waitFor(() => expect(FakeWs.instances.length).toBeGreaterThan(0));
  act(() => lastWs().open());
  act(() =>
    lastWs().serve({
      type: "control",
      phase: "driving",
      driver: { ref: alice.user.ref, name: alice.user.name, since: new Date().toISOString() },
      you: "driver",
      viewers: { count: 0, names: [] },
    }),
  );
  // In the Browser view itself the strip says it; the header line doesn't.
  expect(within(banner()).queryByText("You have the browser")).toBeNull();
  await toChat(router);
  const line = await within(banner()).findByText("You have the browser");
  // The words may truncate in a tight header (Return never does): the whole line is in their title.
  expect(line).toHaveAttribute("title", "You have the browser");
  // The header says Paused once: the badge stays short beside the line.
  expect(within(banner()).queryByText(/Paused ·/)).toBeNull();
  const back = within(banner()).getByRole("link", { name: "Return" });
  expect(back).toHaveAttribute("href", `/agents/${refFor("dev")}/browser`);
  await act(async () => back.click());
  await waitFor(() =>
    expect(router.state.location.pathname).toBe(`/agents/${refFor("dev")}/browser`),
  );
  expect(within(banner()).queryByText("You have the browser")).toBeNull();
});

test("while someone else has the browser, the header outside the Browser view names them with Open browser", async () => {
  over = {
    status: "paused",
    takeover: {
      by: "<@ada>",
      name: "Ada Lovelace",
      since: new Date().toISOString(),
      phase: "held",
    },
  };
  const banner = () => screen.getByRole("banner");
  renderApp(`/agents/${refFor("dev")}/chat`, alice);
  const line = await waitFor(() => within(banner()).getByText("Ada Lovelace has the browser"));
  expect(line).toHaveAttribute("title", "Ada Lovelace has the browser");
  expect(within(banner()).getByRole("link", { name: "Open browser" })).toHaveAttribute(
    "href",
    `/agents/${refFor("dev")}/browser`,
  );
  expect(within(banner()).queryByText(/Paused ·/)).toBeNull();
});

test("an errored agent with a takeover keeps its error line and long badge: the browser line is for Paused only", async () => {
  over = {
    status: "errored",
    lastError: "Claude exited with code 1\nstack trace",
    takeover: {
      by: "<@ada>",
      name: "Ada Lovelace",
      since: new Date().toISOString(),
      phase: "held",
    },
  };
  const banner = () => screen.getByRole("banner");
  renderApp(`/agents/${refFor("dev")}/chat`, alice);
  await waitFor(() => within(banner()).getByText("Claude exited with code 1"));
  expect(within(banner()).queryByText("Ada Lovelace has the browser")).toBeNull();
  expect(within(banner()).queryByRole("link", { name: "Open browser" })).toBeNull();
});

test("a pending restart wins over the browser line of a paused agent", async () => {
  over = {
    status: "paused",
    restartPending: true,
    restartChanges: [],
    takeover: {
      by: "<@ada>",
      name: "Ada Lovelace",
      since: new Date().toISOString(),
      phase: "held",
    },
  };
  const banner = () => screen.getByRole("banner");
  renderApp(`/agents/${refFor("dev")}/chat`, alice);
  await waitFor(() => within(banner()).getByText("Restarts when idle"));
  expect(within(banner()).queryByText("Ada Lovelace has the browser")).toBeNull();
});

test("while this window's takeover is pausing, the header reads Taking the browser · Open browser, never Return", async () => {
  stubViewportGlobals();
  over = {
    viewport: { kind: "agent-browser" },
    status: "paused",
    takeover: {
      by: mentionOf(alice.user.ref),
      name: alice.user.name,
      since: new Date().toISOString(),
      phase: "pausing",
      pausingFor: "turn",
    },
  };
  const banner = () => screen.getByRole("banner");
  const { router } = renderApp(`/agents/${refFor("dev")}/browser`, alice);
  await waitFor(() => expect(FakeWs.instances.length).toBeGreaterThan(0));
  act(() => lastWs().open());
  act(() =>
    lastWs().serve({
      type: "control",
      phase: "pausing",
      pausingFor: "turn",
      driver: { ref: alice.user.ref, name: alice.user.name, since: new Date().toISOString() },
      you: "driver",
      viewers: { count: 0, names: [] },
    }),
  );
  await toChat(router);
  await within(banner()).findByText("Taking the browser");
  expect(within(banner()).getByRole("link", { name: "Open browser" })).toHaveAttribute(
    "href",
    `/agents/${refFor("dev")}/browser`,
  );
  expect(within(banner()).queryByText("You have the browser")).toBeNull();
  expect(within(banner()).queryByRole("link", { name: "Return" })).toBeNull();
});

test("three views show with a takeover alone, without a viewport", async () => {
  over = {
    takeover: {
      by: "<@ada>",
      name: "Ada Lovelace",
      since: new Date().toISOString(),
      phase: "held",
    },
  };
  const banner = () => screen.getByRole("banner");
  renderApp(`/agents/${refFor("dev")}/chat`, alice);
  const views = await waitFor(() => within(banner()).getByRole("navigation", { name: "Views" }));
  expect(
    within(views)
      .getAllByRole("link")
      .map((l) => l.textContent),
  ).toEqual(["Chat", "Session", "Browser"]);
});

const openRequest = () => ({
  reason: "Log in to X",
  to: { ref: alice.user.ref, name: alice.user.name },
  at: new Date().toISOString(),
});

test("three views show with an open handoff request alone, without a viewport", async () => {
  over = { handoff: openRequest() };
  const banner = () => screen.getByRole("banner");
  renderApp(`/agents/${refFor("dev")}/chat`, alice);
  const views = await waitFor(() => within(banner()).getByRole("navigation", { name: "Views" }));
  expect(
    within(views)
      .getAllByRole("link")
      .map((l) => l.textContent),
  ).toEqual(["Chat", "Session", "Browser"]);
});

test("the Browser view shows the request line above the strip", async () => {
  over = { viewport: { kind: "agent-browser" }, handoff: openRequest() };
  renderApp(`/agents/${refFor("dev")}/browser`, alice);
  const reason = await screen.findByText("Log in to X");
  const strip = await screen.findByRole("region", { name: "Browser control" });
  expect(reason.closest("p")).toHaveTextContent(/asked you: Log in to X · \d\d:\d\d$/);
  // Above the strip, in document order.
  expect(reason.compareDocumentPosition(strip) & Node.DOCUMENT_POSITION_FOLLOWING).not.toBe(0);
});

test("without a shared browser the Browser view still shows an open request", async () => {
  over = { viewport: null, handoff: openRequest() };
  renderApp(`/agents/${refFor("dev")}/browser`, alice);
  expect(await screen.findByText("Log in to X")).toBeInTheDocument();
  expect(screen.getByText(/hasn't shared a browser/)).toBeInTheDocument();
});

test("a status frame with a viewport brings the three views and the Browser, without a refetch; one without it takes them away", async () => {
  // Only the socket: stubViewportGlobals' synchronous rAF would never let the status frames flush again.
  vi.stubGlobal("WebSocket", FakeWs);
  const detailFetches = () =>
    vi.mocked(fetch).mock.calls.filter(([u]) => u === `/api/agents/${refFor("dev")}`).length;
  const banner = () => screen.getByRole("banner");
  const { router } = renderApp(`/agents/${refFor("dev")}/chat`, alice);
  await waitFor(() =>
    expect(within(banner()).getByRole("link", { name: "Session" })).toBeInTheDocument(),
  );
  expect(within(banner()).queryByRole("navigation", { name: "Views" })).toBeNull();
  await act(async () => {
    await new Promise((r) => setTimeout(r, 10));
  });
  const fetched = detailFetches();
  const status = (more: Partial<AgentSummary>) =>
    act(() =>
      ws.frame({
        type: "agent_status",
        agent: refFor("dev"),
        status: "idle",
        turnOpen: false,
        restartPending: false,
        restartWaitingOn: 0,
        restartChanges: [],
        ...more,
      }),
    );
  // The agent calls register_viewport: the server publishes a status frame with the viewport.
  status({ viewport: { kind: "agent-browser" } });
  const views = await waitFor(() => within(banner()).getByRole("navigation", { name: "Views" }));
  expect(
    within(views)
      .getAllByRole("link")
      .map((l) => l.textContent),
  ).toEqual(["Chat", "Session", "Browser"]);
  await act(() => router.navigate({ to: "/agents/$ref/browser", params: { ref: refFor("dev") } }));
  expect(await screen.findByRole("region", { name: "Browser control" })).toBeInTheDocument();
  expect(screen.queryByText(/hasn't shared a browser/)).toBeNull();
  expect(detailFetches()).toBe(fetched);
  // Archived elsewhere: the frame omits the viewport, and this window drops it too.
  status({});
  expect(await screen.findByText("Dev agent hasn't shared a browser")).toBeInTheDocument();
  await act(() => router.navigate({ to: "/agents/$ref/chat", params: { ref: refFor("dev") } }));
  await waitFor(() =>
    expect(within(banner()).queryByRole("navigation", { name: "Views" })).toBeNull(),
  );
  expect(detailFetches()).toBe(fetched);
});

test("a status frame with a viewport brings the three views and the Browser, without a refetch; one without it takes them away", async () => {
  // Only the socket: stubViewportGlobals' synchronous rAF would never let the status frames flush again.
  vi.stubGlobal("WebSocket", FakeWs);
  const detailFetches = () =>
    vi.mocked(fetch).mock.calls.filter(([u]) => u === `/api/agents/${refFor("dev")}`).length;
  const banner = () => screen.getByRole("banner");
  const { router } = renderApp(`/agents/${refFor("dev")}/chat`, alice);
  await waitFor(() =>
    expect(within(banner()).getByRole("link", { name: "Session" })).toBeInTheDocument(),
  );
  expect(within(banner()).queryByRole("navigation", { name: "Views" })).toBeNull();
  await act(async () => {
    await new Promise((r) => setTimeout(r, 10));
  });
  const fetched = detailFetches();
  const status = (more: Partial<AgentSummary>) =>
    act(() =>
      ws.frame({
        type: "agent_status",
        agent: refFor("dev"),
        status: "idle",
        turnOpen: false,
        restartPending: false,
        restartWaitingOn: 0,
        restartChanges: [],
        ...more,
      }),
    );
  // The agent calls register_viewport: the server publishes a status frame with the viewport.
  status({ viewport: { kind: "agent-browser" } });
  const views = await waitFor(() => within(banner()).getByRole("navigation", { name: "Views" }));
  expect(
    within(views)
      .getAllByRole("link")
      .map((l) => l.textContent),
  ).toEqual(["Chat", "Session", "Browser"]);
  await act(() => router.navigate({ to: "/agents/$ref/browser", params: { ref: refFor("dev") } }));
  expect(await screen.findByRole("region", { name: "Browser control" })).toBeInTheDocument();
  expect(screen.queryByText(/hasn't shared a browser/)).toBeNull();
  expect(detailFetches()).toBe(fetched);
  // Archived elsewhere: the frame omits the viewport, and this window drops it too.
  status({});
  expect(await screen.findByText("Dev agent hasn't shared a browser")).toBeInTheDocument();
  await act(() => router.navigate({ to: "/agents/$ref/chat", params: { ref: refFor("dev") } }));
  await waitFor(() =>
    expect(within(banner()).queryByRole("navigation", { name: "Views" })).toBeNull(),
  );
  expect(detailFetches()).toBe(fetched);
});

test("the sidebar row links to the chat and is active on both views", async () => {
  const { router } = renderApp(`/agents/${refFor("dev")}/chat`, alice);
  const row = () =>
    document.querySelector<HTMLAnchorElement>(`[data-agent-row="${refFor("dev")}"]`);
  await waitFor(() => expect(row()).not.toBeNull());
  expect(row()).toHaveAttribute("href", `/agents/${refFor("dev")}/chat`);
  expect(row()).toHaveAttribute("aria-current", "page");
  await toSession(router);
  await waitFor(() =>
    expect(router.state.location.pathname).toBe(`/agents/${refFor("dev")}/session`),
  );
  expect(row()).toHaveAttribute("aria-current", "page");
});

test("the header neither remounts across a switch nor renders for ?event or a chat refetch", async () => {
  const { router, queryClient } = renderApp(`/agents/${refFor("dev")}/session`, alice);
  await screen.findByText("Two entries.");
  expect(header.mounts).toBe(1);
  header.renders = 0;
  await toSession(router, { event: 5 });
  await waitFor(() => expect(router.state.location.search).toEqual({ event: 5 }));
  await screen.findByText("Two entries.");
  // `?event=` renders nothing in the header.
  expect(header.renders).toBe(0);
  await toChat(router);
  await waitFor(() => expect(router.state.location.pathname).toBe(`/agents/${refFor("dev")}/chat`));
  await act(async () => {
    await new Promise((r) => setTimeout(r, 30));
  });
  // The switch changes the header's title and its switch label once.
  expect(header.renders).toBeLessThanOrEqual(1);
  const afterSwitch = header.renders;
  await act(() => queryClient.invalidateQueries({ queryKey: ["chat", refFor("dev")] }));
  await act(async () => {
    await new Promise((r) => setTimeout(r, 30));
  });
  // A chat refetch renders nothing in it.
  expect(header.renders).toBe(afterSwitch);
  expect(header.mounts).toBe(1);
});

test("a chat_changed frame through the socket refreshes the open chat once; a reconnect refreshes it once, not twice", async () => {
  renderApp(`/agents/${refFor("dev")}/chat`, alice);
  await waitFor(() => expect(chatRequests).toHaveLength(1));
  await act(async () => {
    await new Promise((r) => setTimeout(r, 10));
  });
  act(() => ws.frame({ type: "chat_changed", agent: refFor("dev") }));
  await waitFor(() => expect(chatRequests).toHaveLength(2));
  // The socket reopens: the chat's own refresh runs, and the global invalidation leaves ["chat"] alone.
  act(() => ws.open());
  await waitFor(() => expect(chatRequests).toHaveLength(3));
  await act(async () => {
    await new Promise((r) => setTimeout(r, 50));
  });
  expect(chatRequests).toHaveLength(3);
});

test("the chat thread is fetched by the route's loader, once, before the view", async () => {
  const { router } = renderApp(`/agents/${refFor("dev")}/chat`, alice);
  await waitFor(() => expect(chatRequests).toEqual([`/api/agents/${refFor("dev")}/chat?`]));
  await toSession(router);
  await toChat(router);
  // Cached now: the second visit refreshes behind it.
  await waitFor(() => expect(chatRequests).toHaveLength(2));
});

test("?message= opens the chat around that message", async () => {
  renderApp(`/agents/${refFor("dev")}/chat?message=m1`, alice);
  await waitFor(() =>
    expect(chatRequests).toEqual([`/api/agents/${refFor("dev")}/chat?around=m1`]),
  );
});

/** jsdom has no layout: a scroll position per element, and a 1000px tall content in a 100px box. */
function stubScrolling() {
  const store = new WeakMap<object, number>();
  const proto = HTMLElement.prototype as unknown as Record<string, unknown>;
  const saved = ["scrollTop", "scrollHeight", "clientHeight"].map(
    (k) => [k, Object.getOwnPropertyDescriptor(proto, k)] as const,
  );
  Object.defineProperty(proto, "scrollTop", {
    configurable: true,
    get() {
      return store.get(this) ?? 0;
    },
    set(v: number) {
      store.set(this, v);
    },
  });
  Object.defineProperty(proto, "scrollHeight", { configurable: true, get: () => 1000 });
  Object.defineProperty(proto, "clientHeight", { configurable: true, get: () => 100 });
  return () => {
    for (const [k, d] of saved) {
      if (d) Object.defineProperty(proto, k, d);
      else Reflect.deleteProperty(proto, k);
    }
  };
}

test("a Chat → Session → Chat switch restores the chat's scroll and pin", async () => {
  const restore = stubScrolling();
  try {
    const { router } = renderApp(`/agents/${refFor("dev")}/chat`, alice);
    const view = async () =>
      waitFor(() => {
        const el = document.querySelector<HTMLElement>("[data-chat-view]");
        expect(el).not.toBeNull();
        return el as HTMLElement;
      });
    const first = await view();
    first.scrollTop = 120;
    act(() => {
      first.dispatchEvent(new Event("scroll"));
    });
    expect(readViewPosition(refFor("dev"), "chat")).toEqual({ top: 120, pinned: false });
    await toSession(router);
    await screen.findByText("Two entries.");
    expect(document.querySelector("[data-chat-view]")).toBeNull();
    await toChat(router);
    expect((await view()).scrollTop).toBe(120);
    // Left at the bottom, it comes back pinned: at the bottom (1000), not at the stored top.
    writeViewPosition(refFor("dev"), "chat", { top: 900, pinned: true });
    await toSession(router);
    await screen.findByText("Two entries.");
    await toChat(router);
    expect((await view()).scrollTop).toBe(1000);
  } finally {
    restore();
  }
});

test("the session keeps its place across a switch, and comes back unpinned: a live event raises the pill", async () => {
  const restore = stubScrolling();
  try {
    const { router } = renderApp(`/agents/${refFor("dev")}/session`, alice);
    await screen.findByText("Two entries.");
    const scroller = () =>
      screen.getByRole("log", { name: "Session" }).parentElement as HTMLElement;
    scroller().scrollTop = 300;
    act(() => {
      scroller().dispatchEvent(new Event("scroll"));
    });
    expect(readViewPosition(refFor("dev"), "session")).toEqual({ top: 300, pinned: false });
    await toChat(router);
    await waitFor(() => expect(document.querySelector("[data-chat-view]")).not.toBeNull());
    await toSession(router);
    await screen.findByText("Two entries.");
    await waitFor(() => expect(scroller().scrollTop).toBe(300));
    // Unpinned: a new live row is counted into the pill, not scrolled to.
    act(() =>
      ws.frame({
        type: "session_event",
        agent: refFor("dev"),
        event: { ...se({ type: "assistant_text", text: "later" }), seq: 11 },
      }),
    );
    expect(await screen.findByRole("button", { name: "1 new message" })).toHaveAttribute(
      "data-shown",
    );
    expect(scroller().scrollTop).toBe(300);
  } finally {
    restore();
  }
});
