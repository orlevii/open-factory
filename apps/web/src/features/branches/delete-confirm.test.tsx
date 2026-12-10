import type { AgentSummary } from "@open-factory/shared";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  RouterProvider,
} from "@tanstack/react-router";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, test, vi } from "vitest";
import { branchesQueryKey } from "@/features/branches/api";
import { DeleteConfirmHost, showDeleteConfirm } from "@/features/branches/delete-confirm";
import { agentsListQueryOptions } from "@/features/session/api";
import { mockApi } from "@/test/mock-api";
import { refFor } from "@/test/refs";
import { agentSummary } from "@/test/session-fixtures";

const notify = vi.hoisted(() => vi.fn());
vi.mock("@/components/ui/toaster", () => ({ notify }));

afterEach(() => {
  cleanup();
  notify.mockReset();
  document.body.style.pointerEvents = "";
  document.body.removeAttribute("data-scroll-locked");
  vi.unstubAllGlobals();
});

const cpo = agentSummary({ ref: refFor("of-cpo"), handle: "of-cpo", displayName: "Factory CPO" });
const branch = {
  ...agentSummary({
    ref: refFor("of-cpo-pricing"),
    handle: "of-cpo-pricing",
    displayName: "Factory CPO · pricing",
    archivedAt: "2026-12-03T14:02:00",
  }),
  kind: "branch",
  branch: {
    name: "pricing",
    briefLine: "",
    parentRef: cpo.ref,
    startedAt: "2026-12-01T10:00:00",
    parentArchived: false,
  },
} satisfies AgentSummary;

function setup(at = `/agents/${branch.ref}/chat`) {
  const root = createRootRoute({ component: () => <DeleteConfirmHost /> });
  const chat = createRoute({
    getParentRoute: () => root,
    path: "/agents/$ref/chat",
    component: () => null,
  });
  const router = createRouter({
    routeTree: root.addChildren([chat]),
    history: createMemoryHistory({ initialEntries: [at] }),
  });
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  qc.setQueryData(agentsListQueryOptions("exclude").queryKey, [cpo]);
  qc.setQueryData(agentsListQueryOptions("only").queryKey, [branch]);
  render(
    <QueryClientProvider client={qc}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  );
  return { qc, router };
}

test("Delete branch… on the branch's own page confirms, deletes, goes to the parent's Chat and toasts Deleted pricing", async () => {
  const api = mockApi({
    [`DELETE /api/agents/${branch.ref}`]: () => new Response(null, { status: 204 }),
  });
  const { qc, router } = setup();
  showDeleteConfirm(branch);
  const dialog = await screen.findByRole("alertdialog", { name: "Delete pricing?" });
  expect(dialog).toHaveTextContent(
    "Its conversation is deleted for good. @of-cpo and the shared workspace aren't affected.",
  );
  expect(within(dialog).getByRole("button", { name: "Cancel" })).toHaveFocus();
  await userEvent.click(within(dialog).getByRole("button", { name: "Delete branch" }));
  await waitFor(() => expect(router.state.location.pathname).toBe(`/agents/${cpo.ref}/chat`));
  expect(api.calls.map((c) => `${c.method} ${c.url}`)).toContain(
    `DELETE /api/agents/${branch.ref}`,
  );
  expect(notify).toHaveBeenCalledWith({ text: "Deleted pricing" });
  expect(qc.getQueryData<AgentSummary[]>(agentsListQueryOptions("only").queryKey)).toEqual([]);
  await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
});

test("Delete branch… from the branch's own page in another case of its ref goes to the parent's Chat", async () => {
  mockApi({
    [`DELETE /api/agents/${branch.ref}`]: () => new Response(null, { status: 204 }),
  });
  const { router } = setup(`/agents/${branch.ref.toUpperCase()}/chat`);
  showDeleteConfirm(branch);
  const dialog = await screen.findByRole("alertdialog", { name: "Delete pricing?" });
  await userEvent.click(within(dialog).getByRole("button", { name: "Delete branch" }));
  await waitFor(() => expect(router.state.location.pathname).toBe(`/agents/${cpo.ref}/chat`));
});

test("Cancel deletes nothing", async () => {
  const api = mockApi({});
  setup();
  showDeleteConfirm(branch);
  const dialog = await screen.findByRole("alertdialog", { name: "Delete pricing?" });
  await userEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
  expect(api.calls.filter((c) => c.method !== "GET")).toEqual([]);
});

test("Delete branch… from another page (the parent's Branches section) stays there and reads the parent's branches again", async () => {
  mockApi({
    [`DELETE /api/agents/${branch.ref}`]: () => new Response(null, { status: 204 }),
  });
  const { qc, router } = setup(`/agents/${cpo.ref}/chat`);
  qc.setQueryData(branchesQueryKey(cpo.ref), { live: [], archived: [] });
  const onDeleted = vi.fn();
  showDeleteConfirm(branch, { onDeleted });
  const dialog = await screen.findByRole("alertdialog", { name: "Delete pricing?" });
  await userEvent.click(within(dialog).getByRole("button", { name: "Delete branch" }));
  await waitFor(() => expect(onDeleted).toHaveBeenCalledOnce());
  expect(qc.getQueryState(branchesQueryKey(cpo.ref))?.isInvalidated).toBe(true);
  expect(router.state.location.pathname).toBe(`/agents/${cpo.ref}/chat`);
  expect(notify).toHaveBeenCalledWith({ text: "Deleted pricing" });
});
