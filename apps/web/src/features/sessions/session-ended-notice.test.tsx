import type { AgentSummary } from "@brownie/shared";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  RouterProvider,
} from "@tanstack/react-router";
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { AgentArchivedNotice } from "@/features/agents/archived-notice";
import { agentsListQueryOptions } from "@/features/session/api";
import { claimRestoreFocus } from "@/features/sessions/restore-focus";
import { SessionEndedNotice } from "@/features/sessions/session-ended-notice";
import { json, mockApi } from "@/test/mock-api";
import { refFor } from "@/test/refs";
import { agentSummary } from "@/test/session-fixtures";

const notify = vi.hoisted(() => vi.fn());
vi.mock("@/components/ui/toaster", () => ({ notify }));

beforeEach(() => {
  // Only the clock: the dates below are this year's ("3 Dec"), whatever year the suite runs in.
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-10T12:00:00"));
});
afterEach(() => {
  cleanup();
  notify.mockReset();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

const cpo = agentSummary({ ref: refFor("of-cpo"), handle: "of-cpo", displayName: "Factory CPO" });
const ended = (
  over: Partial<NonNullable<AgentSummary["session"]>> = {},
  agent: Partial<AgentSummary> = {},
) =>
  agentSummary({
    ref: refFor("of-cpo-pricing"),
    handle: "of-cpo-pricing",
    kind: "session",
    archivedAt: "2026-12-03T14:02:00",
    session: {
      name: "pricing",
      firstLine: "look at pricing",
      parentRef: cpo.ref,
      startedAt: "2026-12-01T10:00:00",
      parentArchived: false,
      endedHow: "handed_back",
      ...over,
    },
    ...agent,
  });

function setup(ui: React.ReactElement, composer = false) {
  const root = createRootRoute({
    component: () => (
      <>
        {ui}
        {composer && <div id="composer" />}
      </>
    ),
  });
  const chat = createRoute({ getParentRoute: () => root, path: "/agents/$ref/chat" });
  const router = createRouter({
    routeTree: root.addChildren([chat]),
    history: createMemoryHistory({ initialEntries: ["/"] }),
  });
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  qc.setQueryData(agentsListQueryOptions("exclude").queryKey, [cpo]);
  render(
    <QueryClientProvider client={qc}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  );
  return qc;
}
const notice = async () => (await screen.findByText(/^Ended /)).closest("div") as HTMLElement;

test.each([
  [{ endedHow: "handed_back" as const }, "Ended 3 Dec, 14:02 · handed back."],
  [
    { endedHow: "human" as const, endedByName: "Or Levi" },
    "Ended 3 Dec, 14:02 · ended by Or Levi.",
  ],
  [{ endedHow: "parent" as const }, "Ended 3 Dec, 14:02 · ended by @of-cpo."],
  [{ endedHow: "idle" as const }, "Ended 3 Dec, 14:02 · ended after 24 hours idle."],
])(
  "an ended session shows how it ended (%j) and that messages go to the parent",
  async (b, first) => {
    setup(<SessionEndedNotice agent={ended(b)} />);
    const el = await notice();
    expect(el).toHaveTextContent(`${first} Messages sent to it go to @of-cpo.`);
    expect(screen.getByRole("button", { name: "Restore" })).not.toHaveAttribute("aria-disabled");
  },
);

test("a session archived with its parent reads Ended 3 Dec, 14:02 · ended with @of-cpo. Messages sent to it aren't delivered while @of-cpo is archived., with Restore blocked by Restore @of-cpo first.", async () => {
  const api = mockApi({});
  setup(
    <SessionEndedNotice
      agent={ended({ endedHow: "with_parent", parentArchived: true, endedByName: "Or" })}
    />,
  );
  const el = await notice();
  expect(el).toHaveTextContent(
    "Ended 3 Dec, 14:02 · ended with @of-cpo. Messages sent to it aren't delivered while @of-cpo is archived.",
  );
  expect(el).not.toHaveTextContent("ended by");
  expect(el).not.toHaveTextContent("go to @of-cpo");
  const restore = screen.getByRole("button", { name: "Restore" });
  expect(restore).toHaveAttribute("aria-disabled", "true");
  const link = screen.getByRole("link", { name: "Restore @of-cpo first." });
  expect(link).toHaveAttribute("href", `/agents/${cpo.ref}/chat`);
  // The reason is tied to the dimmed button, and the link looks like one (underlined).
  expect(restore).toHaveAccessibleDescription("Restore @of-cpo first.");
  expect(link).toHaveClass("underline");
  await userEvent.click(restore);
  expect(api.calls.filter((c) => c.method !== "GET")).toEqual([]);
});

test("a session that ended before its parent was archived keeps its own how and says messages aren't delivered", async () => {
  setup(
    <SessionEndedNotice
      agent={ended({ endedHow: "human", endedByName: "Or", parentArchived: true })}
    />,
  );
  const el = await notice();
  expect(el).toHaveTextContent(
    "Ended 3 Dec, 14:02 · ended by Or. Messages sent to it aren't delivered while @of-cpo is archived.",
  );
});

test("with the parent archived, Restore is disabled with Restore @of-cpo first. linking to it, and a click sends nothing", async () => {
  const api = mockApi({});
  setup(<SessionEndedNotice agent={ended({ parentArchived: true })} />);
  await screen.findByRole("link", { name: "Restore @of-cpo first." });
  await userEvent.click(screen.getByRole("button", { name: "Restore" }));
  expect(api.calls.filter((c) => c.method !== "GET")).toEqual([]);
});

test("Restore's label lines up with the notice's text when it starts a line (S9)", async () => {
  mockApi({});
  setup(<SessionEndedNotice agent={ended({ parentArchived: true })} />);
  await screen.findByRole("link", { name: "Restore @of-cpo first." });
  expect(screen.getByRole("button", { name: "Restore" })).toHaveClass("-ml-2.5");
  // The text gives the pulled-out padding back when the two share a line.
  expect(screen.getByText(/^Ended /)).toHaveClass("pr-2");
});

test("a 409 parent_archived from a race shows the same line inline", async () => {
  const session = ended();
  mockApi({
    [`POST /api/agents/${session.ref}/unarchive`]: () =>
      json(
        {
          error: {
            code: "parent_archived",
            message: "Restore @of-cpo first.",
            parentRef: cpo.ref,
          },
        },
        409,
      ),
  });
  setup(<SessionEndedNotice agent={session} />);
  await userEvent.click(await screen.findByRole("button", { name: "Restore" }));
  const link = await screen.findByRole("link", { name: "Restore @of-cpo first." });
  expect(link).toHaveAttribute("href", `/agents/${cpo.ref}/chat`);
  expect(screen.getByRole("button", { name: "Restore" })).toHaveAttribute("aria-disabled", "true");
  expect(screen.queryByText(/Couldn't restore/)).toBeNull();
});

test("Restore says Restoring @of-cpo-pricing… while in flight", async () => {
  const session = ended();
  let release = () => {};
  mockApi({
    [`POST /api/agents/${session.ref}/unarchive`]: () =>
      new Promise((r) => {
        release = () => r(json({ agent: { ...session, archivedAt: null } }));
      }),
  });
  setup(<SessionEndedNotice agent={session} />);
  await userEvent.click(await screen.findByRole("button", { name: "Restore" }));
  expect(await screen.findByText("Restoring @of-cpo-pricing…")).toBeInTheDocument();
  release();
  await waitFor(() => expect(screen.queryByText("Restoring @of-cpo-pricing…")).toBeNull());
});

test("Restore swaps the notice for the composer and moves focus into it", async () => {
  const session = ended();
  const calls = mockApi({
    [`POST /api/agents/${session.ref}/unarchive`]: () =>
      json({ agent: { ...session, archivedAt: null } }),
  });
  const qc = setup(<SessionEndedNotice agent={session} />, true);
  await userEvent.click(await screen.findByRole("button", { name: "Restore" }));
  await waitFor(() => expect(calls.calls.filter((c) => c.method === "POST")).toHaveLength(1));
  // The composer replaces the notice after the refetch; here it mounts a moment later.
  await waitFor(() => expect(qc.isFetching()).toBe(0));
  const box = document.createElement("textarea");
  document.querySelector("#composer")?.append(box);
  await waitFor(() => expect(box).toHaveFocus());
});

test("a regular archived agent's notice is unchanged", async () => {
  setup(<AgentArchivedNotice agent={cpo} />);
  expect(
    await screen.findByText("This agent is archived. Restore it to send messages."),
  ).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Restore" })).not.toHaveAttribute("aria-disabled");
});

test("after End, focus lands on the notice's Restore button", async () => {
  const session = ended();
  claimRestoreFocus(session.ref);
  setup(<SessionEndedNotice agent={session} />);
  expect(await screen.findByRole("button", { name: "Restore" })).toHaveFocus();
});

test("an end in a past year names the year", async () => {
  setup(<SessionEndedNotice agent={ended({}, { archivedAt: "2025-12-03T14:02:00" })} />);
  expect(await notice()).toHaveTextContent("Ended 3 Dec 2025, 14:02 · handed back.");
});

/** A page holding its own copy of the session, whose parent's state a test flips from outside. */
let setParentArchived: (v: boolean) => void = () => {};
function PageWithSession({ session }: { session: AgentSummary }) {
  const [parentArchived, set] = useState(false);
  setParentArchived = set;
  const b = session.session;
  return (
    <SessionEndedNotice
      agent={{ ...session, ...(b ? { session: { ...b, parentArchived } } : {}) }}
    />
  );
}

test("a refusal by an archived parent holds until the parent's state changes, then Restore is live again", async () => {
  const session = ended();
  mockApi({
    [`POST /api/agents/${session.ref}/unarchive`]: () =>
      json({ error: { code: "parent_archived", message: "x", parentRef: cpo.ref } }, 409),
  });
  setup(<PageWithSession session={session} />);
  await userEvent.click(await screen.findByRole("button", { name: "Restore" }));
  await screen.findByRole("link", { name: "Restore @of-cpo first." });
  // The page learns the parent is archived, then that it was restored: the old refusal is stale.
  act(() => setParentArchived(true));
  expect(screen.getByRole("button", { name: "Restore" })).toHaveAttribute("aria-disabled", "true");
  act(() => setParentArchived(false));
  expect(screen.getByRole("button", { name: "Restore" })).not.toHaveAttribute("aria-disabled");
  expect(screen.queryByRole("link", { name: "Restore @of-cpo first." })).toBeNull();
});

test("an ex-main's notice says it was main and Restore", async () => {
  mockApi({});
  setup(
    <SessionEndedNotice
      agent={ended({ name: null, endedHow: undefined, wasMainUntil: "2026-12-04T11:20:00" })}
    />,
  );
  const el = await screen.findByText(/^This was /);
  expect(el).toHaveTextContent(
    "This was @of-cpo's main conversation until 4 Dec, 11:20, when it couldn't be resumed. Restore it to continue it as a session. Messages sent to it go to @of-cpo.",
  );
  expect(screen.getByRole("button", { name: "Restore" })).not.toHaveAttribute("aria-disabled");
});
