import type { AgentSummary } from "@open-factory/shared";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { archiveAgent } from "@/features/agents/lifecycle";
import { ArchiveConfirmHost } from "@/features/branches/archive-confirm";
import { endBranch } from "@/features/branches/lifecycle";
import { hasRestoreClaim, takeRestoreFocus } from "@/features/branches/restore-focus";
import { json, mockApi } from "@/test/mock-api";
import { refFor } from "@/test/refs";
import { agentSummary } from "@/test/session-fixtures";

const notify = vi.hoisted(() => vi.fn());
vi.mock("@/components/ui/toaster", () => ({ notify }));

beforeEach(() => {
  takeRestoreFocus(branch.ref);
  window.history.pushState({}, "", `/agents/${branch.ref}/chat`);
});
afterEach(() => {
  cleanup();
  notify.mockReset();
  document.body.style.pointerEvents = "";
  document.body.removeAttribute("data-scroll-locked");
  vi.unstubAllGlobals();
});

const branch = {
  ...agentSummary({ handle: "cpo-pricing", displayName: "Pricing" }),
  branch: {
    name: "pricing",
    briefLine: "",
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
const confirmRequired = (branches: string[], working: string[]) =>
  json(
    { error: { code: "confirm_required", message: "Archiving also ends.", branches, working } },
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

test("End on an idle branch archives at once and toasts Ended pricing with Undo", async () => {
  const api = mockApi({ [archiveUrl(branch)]: () => archived(branch) });
  const qc = setup();
  await endBranch(branch, qc);
  expect(api.calls[0]?.body).toEqual({});
  expect(screen.queryByRole("alertdialog")).toBeNull();
  expect(notify).toHaveBeenCalledWith({ text: "Ended pricing", undo: expect.any(Function) });
});

test("End with two working workers opens End pricing? naming them, with End branch and 2 agents; Cancel has focus", async () => {
  mockApi({ [archiveUrl(branch)]: () => confirmRequired([], ["kid-1", "kid-2"]) });
  const qc = setup(workers(2));
  await endBranch(branch, qc);
  const dialog = await screen.findByRole("alertdialog", { name: "End pricing?" });
  expect(dialog).toHaveTextContent(
    "2 agents it started are still working: @kid-1@kid-2. Ending the branch ends them too, and their work is lost.",
  );
  expect(within(dialog).getByRole("button", { name: "End branch and 2 agents" })).toBeTruthy();
  expect(within(dialog).getByRole("button", { name: "Cancel" })).toHaveFocus();
});

test("seven workers list five and and 2 more", async () => {
  const kids = workers(7);
  mockApi({
    [archiveUrl(branch)]: () =>
      confirmRequired(
        [],
        kids.map((k) => k.handle),
      ),
  });
  const qc = setup(kids);
  await endBranch(branch, qc);
  const dialog = await screen.findByRole("alertdialog");
  expect(within(dialog).getAllByText(/^@kid-/)).toHaveLength(5);
  expect(dialog).toHaveTextContent("and 2 more");
  expect(dialog).toHaveTextContent("End branch and 7 agents");
});

test("a 409 after the menu closed still opens the confirm for that agent", async () => {
  let release: () => void = () => {};
  mockApi({
    [archiveUrl(branch)]: () =>
      new Promise<Response>((res) => {
        release = () => res(confirmRequired([], ["kid-1"]));
      }),
  });
  const qc = setup(workers(1));
  // Nothing of the asking menu is mounted, only the host.
  const p = endBranch(branch, qc);
  release();
  await p;
  expect(await screen.findByRole("alertdialog", { name: "End pricing?" })).toBeTruthy();
});

test("the workers finishing while it's open closes it and ends the branch", async () => {
  const kids = workers(2);
  let calls = 0;
  const api = mockApi({
    [archiveUrl(branch)]: () =>
      ++calls === 1 ? confirmRequired([], ["kid-1", "kid-2"]) : archived(branch),
  });
  const qc = setup(kids);
  await endBranch(branch, qc);
  await screen.findByRole("alertdialog");
  act(() => qc.setQueryData(["agents", "exclude"], workers(2, "idle")));
  await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
  await waitFor(() =>
    expect(notify).toHaveBeenCalledWith({ text: "Ended pricing", undo: expect.any(Function) }),
  );
  expect(api.calls.filter((c) => c.method === "POST").map((c) => c.body)).toEqual([{}, {}]);
});

test("a worker that finishes leaves the list and the count follows", async () => {
  mockApi({ [archiveUrl(branch)]: () => confirmRequired([], ["kid-1", "kid-2"]) });
  const qc = setup(workers(2));
  await endBranch(branch, qc);
  await screen.findByRole("alertdialog");
  act(() =>
    qc.setQueryData(["agents", "exclude"], [workers(2)[0], ...workers(2, "idle").slice(1)]),
  );
  const dialog = await screen.findByRole("alertdialog");
  await waitFor(() => expect(dialog).toHaveTextContent("End branch and 1 agent"));
  expect(dialog).not.toHaveTextContent("@kid-2");
});

test("Archive on a parent with live branches opens Archive Factory CPO? with Its 3 branches are archived with it: and Archive Factory CPO and 3 branches", async () => {
  mockApi({ [archiveUrl(cpo)]: () => confirmRequired(["cpo-a", "cpo-b", "cpo-c"], []) });
  const qc = setup();
  await archiveAgent(cpo, qc);
  const dialog = await screen.findByRole("alertdialog", { name: "Archive Factory CPO?" });
  expect(dialog).toHaveTextContent("Its 3 branches are archived with it: @cpo-a@cpo-b@cpo-c.");
  expect(dialog).not.toHaveTextContent("still working");
  expect(
    within(dialog).getByRole("button", { name: "Archive Factory CPO and 3 branches" }),
  ).toBeTruthy();
  expect(within(dialog).getByRole("button", { name: "Cancel" })).toHaveFocus();
});

test("with working spawned agents, the parent confirm adds 2 agents they started are still working: … Their work is lost.", async () => {
  mockApi({
    [archiveUrl(cpo)]: () => confirmRequired(["cpo-a", "cpo-b", "cpo-c"], ["kid-1", "kid-2"]),
  });
  const qc = setup(workers(2));
  await archiveAgent(cpo, qc);
  const dialog = await screen.findByRole("alertdialog", { name: "Archive Factory CPO?" });
  expect(dialog).toHaveTextContent(
    "2 agents they started are still working: @kid-1@kid-2. Their work is lost.",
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
    await screen.findByRole("button", { name: "Archive Factory CPO and 1 branch" }),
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
    [archiveUrl(branch)]: () => (++calls === 1 ? confirmRequired([], ["kid-1"]) : archived(branch)),
  });
  const qc = setup(workers(1));
  await endBranch(branch, qc);
  const dialog = await screen.findByRole("alertdialog");
  expect(hasRestoreClaim(branch.ref)).toBe(false);
  await userEvent.click(within(dialog).getByRole("button", { name: "End branch and 1 agent" }));
  await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
  expect(api.calls.filter((c) => c.method === "POST").map((c) => c.body)).toEqual([
    {},
    { confirm: true },
  ]);
  expect(notify).toHaveBeenCalledWith({ text: "Ended pricing", undo: expect.any(Function) });
  expect(hasRestoreClaim(branch.ref)).toBe(true);
});

test("cancelling the End confirm leaves no Restore claim", async () => {
  mockApi({ [archiveUrl(branch)]: () => confirmRequired([], ["kid-1"]) });
  const qc = setup(workers(1));
  await endBranch(branch, qc);
  await userEvent.click(
    within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Cancel" }),
  );
  expect(hasRestoreClaim(branch.ref)).toBe(false);
});

test("End from a branch whose page isn't open claims nothing", async () => {
  window.history.pushState({}, "", `/agents/${cpo.ref}/chat`);
  mockApi({ [archiveUrl(branch)]: () => archived(branch) });
  const qc = setup();
  await endBranch(branch, qc);
  expect(hasRestoreClaim(branch.ref)).toBe(false);
});

test("a confirm failure shows in the dialog and the dialog stays", async () => {
  let calls = 0;
  mockApi({
    [archiveUrl(branch)]: () =>
      ++calls === 1
        ? confirmRequired([], ["kid-1"])
        : json({ error: { code: "boom", message: "Server broke." } }, 500),
  });
  const qc = setup(workers(1));
  await endBranch(branch, qc);
  const dialog = await screen.findByRole("alertdialog");
  await userEvent.click(within(dialog).getByRole("button", { name: "End branch and 1 agent" }));
  expect(await within(dialog).findByText("Server broke.")).toBeTruthy();
  expect(screen.getByRole("alertdialog")).toBeTruthy();
});

test("a re-409 on confirm reopens the confirm with the new lists", async () => {
  let calls = 0;
  mockApi({
    [archiveUrl(branch)]: () =>
      ++calls === 1 ? confirmRequired([], ["kid-1"]) : confirmRequired([], ["kid-1", "kid-2"]),
  });
  const qc = setup(workers(2));
  await endBranch(branch, qc);
  const dialog = await screen.findByRole("alertdialog");
  await userEvent.click(within(dialog).getByRole("button", { name: "End branch and 1 agent" }));
  const again = await screen.findByRole("button", { name: "End branch and 2 agents" });
  expect(again).toBeTruthy();
  expect(screen.getByRole("alertdialog")).toHaveTextContent("2 agents it started");
  expect(screen.queryByText(/Call archive_agent/)).toBeNull();
});

test("a stale cache that still lists nothing working doesn't loop retries after a fresh 409", async () => {
  const api = mockApi({ [archiveUrl(branch)]: () => confirmRequired([], ["kid-1"]) });
  // The cache says kid-1 is idle: the first open closes and retries once; the retry's 409 stays open.
  const qc = setup(workers(1, "idle"));
  await endBranch(branch, qc);
  expect(await screen.findByRole("alertdialog")).toBeTruthy();
  await new Promise((r) => setTimeout(r, 50));
  expect(api.calls.filter((c) => c.method === "POST")).toHaveLength(2);
  expect(screen.getByRole("alertdialog")).toBeTruthy();
});

test("one working agent reads in the singular in the End confirm", async () => {
  mockApi({ [archiveUrl(branch)]: () => confirmRequired([], ["kid-1"]) });
  const qc = setup(workers(1));
  await endBranch(branch, qc);
  const dialog = await screen.findByRole("alertdialog", { name: "End pricing?" });
  expect(dialog).toHaveTextContent(
    "An agent it started is still working: @kid-1. Ending the branch ends it too, and its work is lost.",
  );
  expect(within(dialog).getByRole("button", { name: "End branch and 1 agent" })).toBeTruthy();
});

test("one branch and one working agent read in the singular in the Archive confirm", async () => {
  mockApi({ [archiveUrl(cpo)]: () => confirmRequired(["cpo-a"], ["kid-1"]) });
  const qc = setup(workers(1));
  await archiveAgent(cpo, qc);
  const dialog = await screen.findByRole("alertdialog", { name: "Archive Factory CPO?" });
  expect(dialog).toHaveTextContent(
    "Its branch @cpo-a is archived with it. An agent it started is still working: @kid-1. Its work is lost.",
  );
  expect(
    within(dialog).getByRole("button", { name: "Archive Factory CPO and 1 branch" }),
  ).toBeTruthy();
});

test("two or more branches and one working agent: the agent is one they started", async () => {
  mockApi({ [archiveUrl(cpo)]: () => confirmRequired(["cpo-a", "cpo-b"], ["kid-1"]) });
  const qc = setup(workers(1));
  await archiveAgent(cpo, qc);
  const dialog = await screen.findByRole("alertdialog", { name: "Archive Factory CPO?" });
  expect(dialog).toHaveTextContent(
    "Its 2 branches are archived with it: @cpo-a@cpo-b. An agent they started is still working: @kid-1. Its work is lost.",
  );
  expect(dialog).not.toHaveTextContent("An agent it started");
});
