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
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { TooltipProvider } from "@/components/ui/tooltip";
import { archiveAgent } from "@/features/agents/lifecycle";
import { ArchiveConfirmHost } from "@/features/sessions/archive-confirm";
import { endSession } from "@/features/sessions/lifecycle";
import { hasRestoreClaim, takeRestoreFocus } from "@/features/sessions/restore-focus";
import { json, mockApi } from "@/test/mock-api";
import { refFor } from "@/test/refs";
import { agentSummary } from "@/test/session-fixtures";

const notify = vi.hoisted(() => vi.fn());
vi.mock("@/components/ui/toaster", () => ({ notify }));

beforeEach(() => {
  takeRestoreFocus(session.ref);
  window.history.pushState({}, "", `/agents/${session.ref}/chat`);
});
afterEach(() => {
  cleanup();
  notify.mockReset();
  document.body.style.pointerEvents = "";
  document.body.removeAttribute("data-scroll-locked");
  vi.unstubAllGlobals();
});

const session = {
  ...agentSummary({ handle: "cpo-pricing", displayName: "Pricing" }),
  session: {
    name: "pricing",
    firstLine: "",
    parentRef: refFor("cpo"),
    startedAt: "2026-12-10T10:00:00Z",
    parentArchived: false,
  },
} satisfies AgentSummary;
const cpo = agentSummary({ handle: "cpo", displayName: "Factory CPO" });

const workers = (n: number, status: AgentSummary["status"] = "working") =>
  Array.from({ length: n }, (_, i) =>
    agentSummary({ handle: `kid-${i + 1}`, status, kind: "ephemeral" }),
  );
const confirmRequired = (sessions: string[], working: string[]) =>
  json(
    { error: { code: "confirm_required", message: "Archiving also ends.", sessions, working } },
    409,
  );

function setup(agents: AgentSummary[] = []) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  qc.setQueryData(["agents", "exclude"], agents);
  render(
    <QueryClientProvider client={qc}>
      <ArchiveConfirmHost />
    </QueryClientProvider>,
  );
  return qc;
}
const archiveUrl = (r: AgentSummary) => `POST /api/agents/${refFor(r.handle)}/archive`;
const archived = (r: AgentSummary) => json({ agent: { ...r, archivedAt: "2026-12-10T10:00:00Z" } });

test("End on an idle session archives at once and toasts Ended pricing with Undo", async () => {
  const api = mockApi({ [archiveUrl(session)]: () => archived(session) });
  const qc = setup();
  await endSession(session, qc);
  expect(api.calls[0]?.body).toEqual({});
  expect(screen.queryByRole("alertdialog")).toBeNull();
  expect(notify).toHaveBeenCalledWith({ text: "Ended pricing", undo: expect.any(Function) });
});

test("End with two working workers opens End pricing? naming them, with End session and 2 agents; Cancel has focus", async () => {
  mockApi({ [archiveUrl(session)]: () => confirmRequired([], ["kid-1", "kid-2"]) });
  const qc = setup(workers(2));
  await endSession(session, qc);
  const dialog = await screen.findByRole("alertdialog", { name: "End pricing?" });
  expect(dialog).toHaveTextContent(
    "2 agents it started are still working: @kid-1, @kid-2. Ending the session ends them too, and their work is lost.",
  );
  expect(within(dialog).getByRole("button", { name: "End session and 2 agents" })).toBeTruthy();
  expect(within(dialog).getByRole("button", { name: "Cancel" })).toHaveFocus();
});

test("seven workers list five and and 2 more", async () => {
  const kids = workers(7);
  mockApi({
    [archiveUrl(session)]: () =>
      confirmRequired(
        [],
        kids.map((k) => k.handle),
      ),
  });
  const qc = setup(kids);
  await endSession(session, qc);
  const dialog = await screen.findByRole("alertdialog");
  expect(within(dialog).getAllByText(/^@kid-/)).toHaveLength(5);
  expect(dialog).toHaveTextContent(
    "still working: @kid-1, @kid-2, @kid-3, @kid-4, @kid-5 and 2 more. Ending the session",
  );
  expect(dialog).toHaveTextContent("End session and 7 agents");
});

test("a 409 after the menu closed still opens the confirm for that agent", async () => {
  let release: () => void = () => {};
  mockApi({
    [archiveUrl(session)]: () =>
      new Promise<Response>((res) => {
        release = () => res(confirmRequired([], ["kid-1"]));
      }),
  });
  const qc = setup(workers(1));
  // Nothing of the asking menu is mounted, only the host.
  const p = endSession(session, qc);
  release();
  await p;
  expect(await screen.findByRole("alertdialog", { name: "End pricing?" })).toBeTruthy();
});

test("the workers finishing while it's open closes it and ends the session", async () => {
  const kids = workers(2);
  let calls = 0;
  const api = mockApi({
    [archiveUrl(session)]: () =>
      ++calls === 1 ? confirmRequired([], ["kid-1", "kid-2"]) : archived(session),
  });
  const qc = setup(kids);
  await endSession(session, qc);
  await screen.findByRole("alertdialog");
  act(() => qc.setQueryData(["agents", "exclude"], workers(2, "idle")));
  await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
  await waitFor(() =>
    expect(notify).toHaveBeenCalledWith({ text: "Ended pricing", undo: expect.any(Function) }),
  );
  expect(api.calls.filter((c) => c.method === "POST").map((c) => c.body)).toEqual([{}, {}]);
});

test("a worker that finishes leaves the list and the count follows", async () => {
  mockApi({ [archiveUrl(session)]: () => confirmRequired([], ["kid-1", "kid-2"]) });
  const qc = setup(workers(2));
  await endSession(session, qc);
  await screen.findByRole("alertdialog");
  act(() =>
    qc.setQueryData(["agents", "exclude"], [workers(2)[0], ...workers(2, "idle").slice(1)]),
  );
  const dialog = await screen.findByRole("alertdialog");
  await waitFor(() => expect(dialog).toHaveTextContent("End session and 1 agent"));
  expect(dialog).not.toHaveTextContent("@kid-2");
});

test("Archive on a parent with live sessions opens Archive Factory CPO? with Its 3 live sessions end too: and Archive Factory CPO and 3 sessions", async () => {
  mockApi({ [archiveUrl(cpo)]: () => confirmRequired(["cpo-a", "cpo-b", "cpo-c"], []) });
  const qc = setup();
  await archiveAgent(cpo, qc);
  const dialog = await screen.findByRole("alertdialog", { name: "Archive Factory CPO?" });
  expect(dialog).toHaveTextContent("Its 3 live sessions end too: @cpo-a, @cpo-b, @cpo-c.");
  expect(dialog).not.toHaveTextContent("still working");
  expect(
    within(dialog).getByRole("button", { name: "Archive Factory CPO and 3 sessions" }),
  ).toBeTruthy();
  expect(within(dialog).getByRole("button", { name: "Cancel" })).toHaveFocus();
});

test("workers whose session the cache can't tell fall back to the count of sessions: 3 sessions read they", async () => {
  mockApi({
    [archiveUrl(cpo)]: () => confirmRequired(["cpo-a", "cpo-b", "cpo-c"], ["kid-1", "kid-2"]),
  });
  const qc = setup(workers(2));
  await archiveAgent(cpo, qc);
  const dialog = await screen.findByRole("alertdialog", { name: "Archive Factory CPO?" });
  expect(dialog).toHaveTextContent(
    "2 agents they started are still working: @kid-1, @kid-2. Their work is lost.",
  );
});

test("confirming the parent archive re-posts with confirm: true", async () => {
  const api = mockApi({
    [archiveUrl(cpo)]: (body) =>
      (body as { confirm?: boolean })?.confirm ? archived(cpo) : confirmRequired(["cpo-a"], []),
  });
  const qc = setup();
  await archiveAgent(cpo, qc);
  await userEvent.click(
    await screen.findByRole("button", { name: "Archive Factory CPO and 1 session" }),
  );
  await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
  expect(api.calls.filter((c) => c.method === "POST").map((c) => c.body)).toEqual([
    {},
    { confirm: true },
  ]);
  expect(notify).toHaveBeenCalledWith({ text: "Archived @cpo.", undo: expect.any(Function) });
});

test("confirming End re-posts {confirm:true}, toasts Ended, and claims Restore focus only then", async () => {
  let calls = 0;
  const api = mockApi({
    [archiveUrl(session)]: () =>
      ++calls === 1 ? confirmRequired([], ["kid-1"]) : archived(session),
  });
  const qc = setup(workers(1));
  await endSession(session, qc);
  const dialog = await screen.findByRole("alertdialog");
  expect(hasRestoreClaim(session.ref)).toBe(false);
  await userEvent.click(within(dialog).getByRole("button", { name: "End session and 1 agent" }));
  await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
  expect(api.calls.filter((c) => c.method === "POST").map((c) => c.body)).toEqual([
    {},
    { confirm: true },
  ]);
  expect(notify).toHaveBeenCalledWith({ text: "Ended pricing", undo: expect.any(Function) });
  expect(hasRestoreClaim(session.ref)).toBe(true);
});

test("cancelling the End confirm leaves no Restore claim", async () => {
  mockApi({ [archiveUrl(session)]: () => confirmRequired([], ["kid-1"]) });
  const qc = setup(workers(1));
  await endSession(session, qc);
  await userEvent.click(
    within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Cancel" }),
  );
  expect(hasRestoreClaim(session.ref)).toBe(false);
});

test("End from a session whose page isn't open claims nothing", async () => {
  window.history.pushState({}, "", `/agents/${cpo.ref}/chat`);
  mockApi({ [archiveUrl(session)]: () => archived(session) });
  const qc = setup();
  await endSession(session, qc);
  expect(hasRestoreClaim(session.ref)).toBe(false);
});

test("a confirm failure shows in the dialog and the dialog stays", async () => {
  let calls = 0;
  mockApi({
    [archiveUrl(session)]: () =>
      ++calls === 1
        ? confirmRequired([], ["kid-1"])
        : json({ error: { code: "boom", message: "Server broke." } }, 500),
  });
  const qc = setup(workers(1));
  await endSession(session, qc);
  const dialog = await screen.findByRole("alertdialog");
  await userEvent.click(within(dialog).getByRole("button", { name: "End session and 1 agent" }));
  expect(await within(dialog).findByText("Server broke.")).toBeTruthy();
  expect(screen.getByRole("alertdialog")).toBeTruthy();
});

test("a re-409 on confirm reopens the confirm with the new lists", async () => {
  let calls = 0;
  mockApi({
    [archiveUrl(session)]: () =>
      ++calls === 1 ? confirmRequired([], ["kid-1"]) : confirmRequired([], ["kid-1", "kid-2"]),
  });
  const qc = setup(workers(2));
  await endSession(session, qc);
  const dialog = await screen.findByRole("alertdialog");
  await userEvent.click(within(dialog).getByRole("button", { name: "End session and 1 agent" }));
  const again = await screen.findByRole("button", { name: "End session and 2 agents" });
  expect(again).toBeTruthy();
  expect(screen.getByRole("alertdialog")).toHaveTextContent("2 agents it started");
  expect(screen.queryByText(/Call archive_agent/)).toBeNull();
});

test("a stale cache that still lists nothing working doesn't loop retries after a fresh 409", async () => {
  const api = mockApi({ [archiveUrl(session)]: () => confirmRequired([], ["kid-1"]) });
  // The cache says kid-1 is idle: the first open closes and retries once; the retry's 409 stays open.
  const qc = setup(workers(1, "idle"));
  await endSession(session, qc);
  expect(await screen.findByRole("alertdialog")).toBeTruthy();
  await new Promise((r) => setTimeout(r, 50));
  expect(api.calls.filter((c) => c.method === "POST")).toHaveLength(2);
  expect(screen.getByRole("alertdialog")).toBeTruthy();
});

test("one working agent reads in the singular in the End confirm", async () => {
  mockApi({ [archiveUrl(session)]: () => confirmRequired([], ["kid-1"]) });
  const qc = setup(workers(1));
  await endSession(session, qc);
  const dialog = await screen.findByRole("alertdialog", { name: "End pricing?" });
  expect(dialog).toHaveTextContent(
    "An agent it started is still working: @kid-1. Ending the session ends it too, and its work is lost.",
  );
  expect(within(dialog).getByRole("button", { name: "End session and 1 agent" })).toBeTruthy();
});

test("one session and one working agent read in the singular in the Archive confirm", async () => {
  mockApi({ [archiveUrl(cpo)]: () => confirmRequired(["cpo-a"], ["kid-1"]) });
  const qc = setup(workers(1));
  await archiveAgent(cpo, qc);
  const dialog = await screen.findByRole("alertdialog", { name: "Archive Factory CPO?" });
  expect(dialog).toHaveTextContent(
    "Its live session @cpo-a ends too. An agent it started is still working: @kid-1. Its work is lost.",
  );
  expect(
    within(dialog).getByRole("button", { name: "Archive Factory CPO and 1 session" }),
  ).toBeTruthy();
});

const workerOf = (handle: string, session: string) =>
  agentSummary({
    handle,
    kind: "ephemeral",
    status: "working",
    reportsTo: { kind: "agent", ref: refFor(session), handle: session },
  });

test("D13: one working agent is always one it started, whatever the count of sessions", async () => {
  mockApi({ [archiveUrl(cpo)]: () => confirmRequired(["cpo-a", "cpo-b"], ["kid-1"]) });
  const qc = setup([workerOf("kid-1", "cpo-b")]);
  await archiveAgent(cpo, qc);
  const dialog = await screen.findByRole("alertdialog", { name: "Archive Factory CPO?" });
  expect(dialog).toHaveTextContent(
    "Its 2 live sessions end too: @cpo-a, @cpo-b. An agent it started is still working: @kid-1. Its work is lost.",
  );
});

test("D13: two working agents of one session (of two) are agents it started", async () => {
  mockApi({ [archiveUrl(cpo)]: () => confirmRequired(["cpo-a", "cpo-b"], ["kid-1", "kid-2"]) });
  const qc = setup([workerOf("kid-1", "cpo-a"), workerOf("kid-2", "cpo-a")]);
  await archiveAgent(cpo, qc);
  const dialog = await screen.findByRole("alertdialog", { name: "Archive Factory CPO?" });
  expect(dialog).toHaveTextContent(
    "2 agents it started are still working: @kid-1, @kid-2. Their work is lost.",
  );
});

test("D13: working agents of several sessions are agents they started", async () => {
  mockApi({ [archiveUrl(cpo)]: () => confirmRequired(["cpo-a", "cpo-b"], ["kid-1", "kid-2"]) });
  const qc = setup([workerOf("kid-1", "cpo-a"), workerOf("kid-2", "cpo-b")]);
  await archiveAgent(cpo, qc);
  const dialog = await screen.findByRole("alertdialog", { name: "Archive Factory CPO?" });
  expect(dialog).toHaveTextContent(
    "2 agents they started are still working: @kid-1, @kid-2. Their work is lost.",
  );
});

test("D13: a worker's worker belongs to the session above it", async () => {
  mockApi({ [archiveUrl(cpo)]: () => confirmRequired(["cpo-a", "cpo-b"], ["kid-1", "kid-2"]) });
  const qc = setup([workerOf("kid-1", "cpo-a"), workerOf("kid-2", "kid-1")]);
  await archiveAgent(cpo, qc);
  const dialog = await screen.findByRole("alertdialog", { name: "Archive Factory CPO?" });
  expect(dialog).toHaveTextContent("2 agents it started are still working:");
});

test("D13: unknown workers under one session fall back to it", async () => {
  mockApi({ [archiveUrl(cpo)]: () => confirmRequired(["cpo-a"], ["kid-1", "kid-2"]) });
  const qc = setup(workers(2));
  await archiveAgent(cpo, qc);
  const dialog = await screen.findByRole("alertdialog", { name: "Archive Factory CPO?" });
  expect(dialog).toHaveTextContent(
    "Its live session @cpo-a ends too. 2 agents it started are still working: @kid-1, @kid-2. Their work is lost.",
  );
});

test("sessions past five read @a, @b, @c, @d, @e and 2 more.", async () => {
  const many = ["cpo-a", "cpo-b", "cpo-c", "cpo-d", "cpo-e", "cpo-f", "cpo-g"];
  mockApi({ [archiveUrl(cpo)]: () => confirmRequired(many, []) });
  const qc = setup();
  await archiveAgent(cpo, qc);
  const dialog = await screen.findByRole("alertdialog", { name: "Archive Factory CPO?" });
  expect(dialog).toHaveTextContent(
    "Its 7 live sessions end too: @cpo-a, @cpo-b, @cpo-c, @cpo-d, @cpo-e and 2 more.",
  );
});

async function openWithChip() {
  const kid = workerOf("kid-1", "cpo-pricing");
  mockApi({ [archiveUrl(session)]: () => confirmRequired([], ["kid-1", "kid-9"]) });
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  qc.setQueryData(
    ["agents", "exclude"],
    [kid, agentSummary({ handle: "kid-9", status: "working" })],
  );
  qc.setQueryData(["principals"], {
    byRef: new Map([
      [
        kid.ref,
        {
          id: `id-${kid.ref}`,
          ref: kid.ref,
          handle: "kid-1",
          kind: "agent",
          name: "Kid One",
          state: "live",
          avatar: { avatarVersion: null, color: null },
        },
      ],
    ]),
    unknown: new Set(),
  });
  const root = createRootRoute({
    component: () => (
      <TooltipProvider>
        <ArchiveConfirmHost />
      </TooltipProvider>
    ),
  });
  const router = createRouter({
    routeTree: root.addChildren([
      createRoute({ getParentRoute: () => root, path: "/", component: () => null }),
      createRoute({ getParentRoute: () => root, path: "/agents/$ref/chat", component: () => null }),
    ]),
    history: createMemoryHistory({ initialEntries: ["/"] }),
  });
  render(
    <QueryClientProvider client={qc}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  );
  await act(() => router.load());
  await endSession(session, qc);
  const dialog = await screen.findByRole("alertdialog", { name: "End pricing?" });
  return { dialog, kid, router };
}

test("a known agent's chip is its Mention (avatar, link to its Chat); following it closes the dialog", async () => {
  const { dialog, kid, router } = await openWithChip();
  const chip = within(dialog).getByRole("link", { name: /@kid-1/ });
  expect(chip).toHaveAttribute("href", `/agents/${kid.ref}/chat`);
  expect(chip.querySelector("[data-agent-avatar]")).not.toBeNull();
  expect(chip).not.toHaveClass("font-mono");
  // kid-9 isn't in the principals cache: the chip's look with its handle, never "@…".
  const plain = dialog.querySelector('[data-handle="kid-9"]');
  expect(plain).toHaveTextContent("@kid-9");
  expect(dialog).not.toHaveTextContent("@…");
  await userEvent.click(chip);
  await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
  expect(router.state.location.pathname).toBe(`/agents/${kid.ref}/chat`);
});

test("a modified click on a chip (ctrl, meta, shift, alt) or a middle click leaves the confirm open", async () => {
  const { dialog, kid } = await openWithChip();
  const chip = within(dialog).getByRole("link", { name: /@kid-1/ });
  for (const key of ["ctrlKey", "metaKey", "shiftKey", "altKey"]) {
    fireEvent.click(chip, { [key]: true });
    expect(screen.queryByRole("alertdialog"), key).not.toBeNull();
  }
  fireEvent.click(chip, { button: 1 });
  expect(screen.getByRole("alertdialog", { name: "End pricing?" })).toBeInTheDocument();
  expect(chip).toHaveAttribute("href", `/agents/${kid.ref}/chat`);
});
