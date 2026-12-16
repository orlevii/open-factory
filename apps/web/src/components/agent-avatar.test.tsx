import { type AgentStatus, agentStatusSchema } from "@brownie/shared";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, waitFor } from "@testing-library/react";
import { expect, test, vi } from "vitest";
import { mintLinks } from "@/test/fake-links";
import { mockApi } from "@/test/mock-api";
import { refFor } from "@/test/refs";
import { agentSummary } from "@/test/session-fixtures";
import { AgentAvatar } from "./agent-avatar";

test("draws the generated face, aria-hidden", () => {
  const { container } = render(<AgentAvatar color={null} agentRef={refFor("lead")} size={20} />);
  expect(container.firstElementChild).toHaveAttribute("aria-hidden", "true");
  expect(container.querySelector("svg")).not.toBeNull();
});

test("the agent's own avatar.svg lies over the face and hides on error; a new version retries", async () => {
  mockApi({ "POST /api/links": mintLinks() });
  const { container, rerender } = render(
    <AgentAvatar color={null} agentRef={refFor("a")} avatarVersion="1-6" size={20} />,
  );
  const img = await waitFor(() => {
    const el = container.querySelector("img");
    if (!el) throw new Error("no override img");
    return el;
  });
  // The browser loads it itself, so the link is signed (no cookie inside the shell's frame).
  expect(img.getAttribute("src")).toMatch(
    new RegExp(
      `^/api/agents/${refFor("a")}/avatar\\.svg\\?v=1-6&uid=u1&sid=s1&exp=\\d+&sig=sig\\d+$`,
    ),
  );
  expect(img).toHaveAttribute("decoding", "async");
  fireEvent.error(img);
  expect(container.querySelector("img")).toBeNull();
  expect(container.querySelector("svg")).not.toBeNull();
  rerender(<AgentAvatar color={null} agentRef={refFor("a")} avatarVersion="2-6" size={20} />);
  await waitFor(() => expect(container.querySelector("img")).not.toBeNull());
});

test.each([
  ["working", "working"],
  ["errored", "errored"],
  ["rate_limited", "rate_limited"],
  ["queued", "queued"],
  ["waiting", "waiting"],
])("badge shape for %s", (s) => {
  const { container } = render(
    <AgentAvatar color={null} agentRef={refFor("a")} size={20} status={s as AgentStatus} />,
  );
  expect(container.querySelector(`[data-status-mark="${s}"]`)).not.toBeNull();
});

test.each(["idle", "hibernated", "terminated"])("no badge at rest: %s", (s) => {
  const { container } = render(
    <AgentAvatar color={null} agentRef={refFor("a")} size={20} status={s as AgentStatus} />,
  );
  expect(container.querySelector("[data-status-mark]")).toBeNull();
});

test("no badge hole without a status", () => {
  const { container } = render(<AgentAvatar color={null} agentRef={refFor("a")} size={20} />);
  expect(container.querySelector(".bwn-avatar-cut")).toBeNull();
});

function px(v: string | null | undefined) {
  return Number.parseFloat(v ?? "");
}

function badgeGeometry(container: HTMLElement) {
  const mark = container.querySelector<HTMLElement | SVGElement>("[data-status-mark]");
  const cut = container.querySelector<HTMLElement>(".bwn-avatar-cut");
  if (!mark || !cut) throw new Error("no badge");
  const w = px(mark.style.width || mark.getAttribute("width"));
  const h = px(mark.style.height || mark.getAttribute("height"));
  return {
    w,
    h,
    box: px(cut.style.getPropertyValue("--mark")),
    hole: px(cut.style.getPropertyValue("--hole")),
  };
}

test.each([
  [16, "rate_limited", 4, 4],
  [20, "rate_limited", 6, 6],
  [24, "rate_limited", 6, 6],
  [16, "queued", 6, 6],
  [16, "waiting", 6, 6],
  [20, "waiting", 6, 6],
  [24, "waiting", 6, 6],
  [20, "queued", 6, 6],
  [16, "paused", 6, 6],
  [20, "paused", 6, 6],
  [24, "paused", 6, 6],
  [16, "errored", 4, 4],
  [20, "errored", 6, 6],
  [24, "errored", 6, 6],
] as const)(
  "size %i %s badge is %ix%i, its hole 2px larger (4px for paused's square)",
  (size, status, w, h) => {
    const { container } = render(
      <AgentAvatar color={null} agentRef={refFor("a")} size={size} status={status} />,
    );
    const g = badgeGeometry(container);
    expect([g.w, g.h]).toEqual([w, h]);
    expect(g.box).toBe(Math.max(w, h));
    expect(g.hole).toBe(g.box + (status === "paused" ? 4 : 2));
  },
);

test.each([16, 20, 24, 48] as const)("size %i: a working badge uses the badge eyes", (size) => {
  const { container } = render(
    <AgentAvatar color={null} agentRef={refFor("a")} size={size} status="working" />,
  );
  const mark = container.querySelector('[data-status-mark="working"]');
  expect(mark).toHaveAttribute("data-working-eyes");
  expect(mark).toHaveAttribute("data-size", "badge");
});

test.each(agentStatusSchema.options)("%s: a hole exactly when there is a badge", (s) => {
  // The hole and the mark are decided in two places; every status must agree.
  const { container } = render(
    <AgentAvatar color={null} agentRef={refFor("a")} size={20} status={s} />,
  );
  const mark = container.querySelector("[data-status-mark]") !== null;
  expect(container.querySelector(".bwn-avatar-cut") !== null).toBe(mark);
});

test("no face's parts share a React key (eyes, mouth and accessory are siblings)", () => {
  const error = vi.spyOn(console, "error").mockImplementation(() => {});
  try {
    for (let i = 0; i < 200; i++)
      render(<AgentAvatar color={null} agentRef={`agent-${i}`} size={16} />);
    render(<AgentAvatar color={null} agentRef={refFor("dev-old")} size={16} />);
    expect(error.mock.calls.filter((c) => String(c[0]).includes("same key"))).toEqual([]);
  } finally {
    error.mockRestore();
  }
});

test("an explicit colour fills the face over the handle's seed; Auto keeps the seed", () => {
  const fillOf = (c: HTMLElement) => c.querySelector("svg g")?.getAttribute("fill");
  const auto = render(<AgentAvatar color={null} agentRef={refFor("lead")} size={20} />);
  const seeded = fillOf(auto.container);
  expect(seeded).toMatch(/^var\(--avatar-(?:[1-9]|1[0-2])\)$/);
  const picked = render(<AgentAvatar color={12} agentRef={refFor("lead")} size={20} />);
  expect(fillOf(picked.container)).toBe("var(--avatar-12)");
  const other = render(<AgentAvatar color={1} agentRef={refFor("lead")} size={20} />);
  expect(fillOf(other.container)).toBe("var(--avatar-1)");
});

test("its avatar.svg still lies over the colour", async () => {
  mockApi({ "POST /api/links": mintLinks() });
  const { container } = render(
    <AgentAvatar color={5} agentRef={refFor("a")} avatarVersion="1-6" size={20} />,
  );
  await waitFor(() => expect(container.querySelector("img")).not.toBeNull());
});

test("a session draws its parent's face wherever it is drawn: the cached lists resolve its seed, live or ended", () => {
  const session = agentSummary({
    ref: refFor("p-pricing"),
    handle: "p-pricing",
    kind: "session",
    session: {
      name: "pricing",
      firstLine: "x",
      parentRef: refFor("p"),
      startedAt: "2026-12-10T10:00:00.000Z",
      parentArchived: false,
    },
  });
  const qc = new QueryClient();
  const face = (ref: string) => {
    const { container, unmount } = render(
      <QueryClientProvider client={qc}>
        <AgentAvatar color={null} agentRef={ref} size={20} />
      </QueryClientProvider>,
    );
    const html = container.querySelector("svg")?.outerHTML;
    unmount();
    return html;
  };
  const parentFace = face(refFor("p"));
  // Not cached yet: the session is itself.
  expect(face(refFor("p-pricing"))).not.toBe(parentFace);
  qc.setQueryData(["agents", "only"], [session]);
  expect(face(refFor("p-pricing"))).toBe(parentFace);
  // It follows the cache: a list arriving after the first draw re-seeds it.
  const qc2 = new QueryClient();
  const { container } = render(
    <QueryClientProvider client={qc2}>
      <AgentAvatar color={null} agentRef={refFor("p-pricing")} size={20} />
    </QueryClientProvider>,
  );
  expect(container.querySelector("svg")?.outerHTML).not.toBe(parentFace);
  act(() => qc2.setQueryData(["agents", "exclude"], [session]));
  expect(container.querySelector("svg")?.outerHTML).toBe(parentFace);
});

test("an ended session known only by its own detail (its page) wears its parent's face too", () => {
  const session = agentSummary({
    ref: refFor("p-launch"),
    handle: "p-launch",
    kind: "session",
    archivedAt: "2026-12-10T10:00:00.000Z",
    session: {
      name: "launch",
      firstLine: "x",
      parentRef: refFor("p"),
      startedAt: "2026-12-10T09:00:00.000Z",
      parentArchived: true,
    },
  });
  const qc = new QueryClient();
  const draw = (ref: string) =>
    render(
      <QueryClientProvider client={qc}>
        <AgentAvatar color={null} agentRef={ref} size={24} />
      </QueryClientProvider>,
    ).container.querySelector("svg")?.outerHTML;
  const parentFace = draw(refFor("p"));
  qc.setQueryData(["agent", session.ref], { agent: session, queue: [], lastSeq: 0 });
  expect(draw(session.ref)).toBe(parentFace);
});

test("N avatars share one cache subscription, and an unrelated cache event does no seed work", () => {
  const qc = new QueryClient();
  const cache = qc.getQueryCache();
  const subscribe = vi.spyOn(cache, "subscribe");
  const { unmount } = render(
    <QueryClientProvider client={qc}>
      {Array.from({ length: 25 }, (_, i) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: a fixed list
        <AgentAvatar key={i} color={null} agentRef={refFor(`a${i}`)} size={20} />
      ))}
    </QueryClientProvider>,
  );
  expect(subscribe).toHaveBeenCalledTimes(1);
  const read = vi.spyOn(qc, "getQueryData");
  act(() => qc.setQueryData(["principals"], { byRef: new Map(), unknown: new Set() }));
  act(() => qc.setQueryData(["tasks"], []));
  expect(read).not.toHaveBeenCalled();
  // The agents list does reach them.
  act(() => qc.setQueryData(["agents", "exclude"], []));
  expect(read).toHaveBeenCalled();
  unmount();
  // The last avatar leaving drops the subscription.
  subscribe.mockClear();
  render(
    <QueryClientProvider client={qc}>
      <AgentAvatar color={null} agentRef={refFor("z")} size={20} />
    </QueryClientProvider>,
  );
  expect(subscribe).toHaveBeenCalledTimes(1);
});
