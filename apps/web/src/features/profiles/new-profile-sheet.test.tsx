import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { notify } from "@/components/ui/toaster";
import { clearDraft, hasDraft, resetDrafts } from "@/features/sheets/drafts";
import {
  closeSheet,
  getSheetState,
  openChildSheet,
  openSheet,
} from "@/features/sheets/sheet-store";
import { fakeMatchMedia } from "@/test/fake-match-media";
import { json, mockApi } from "@/test/mock-api";
import { alice, renderApp } from "@/test/render-app";

vi.mock("@/lib/auth-client", () => ({ authClient: { getSession: vi.fn() } }));
vi.mock("@/lib/ws", () => ({
  connectWs: () => ({ close() {}, status: () => "open", send: () => true }),
}));
vi.mock("@/components/ui/toaster", async (orig) => ({
  ...(await orig<typeof import("@/components/ui/toaster")>()),
  notify: vi.fn(),
}));

// biome-ignore lint/suspicious/noThenProperty: SheetSpec's field, not a thenable
const EDITOR = { kind: "new-profile", then: "open-editor" } as const;
// biome-ignore lint/suspicious/noThenProperty: ChildSpec's field, not a thenable
const STACKED = { kind: "new-profile", then: "return" } as const;

beforeEach(() => {
  fakeMatchMedia.install(false);
  clearDraft("new-profile");
  vi.mocked(notify).mockClear();
});
afterEach(() => {
  act(() => closeSheet());
  vi.unstubAllGlobals();
});

const detail = (name: string) => ({
  profile: {
    name,
    path: `/d/${name}`,
    files: [],
    issues: [],
    spawnableBy: [],
    avatar: { version: null, tooLarge: false },
  },
});
function base() {
  let release: (r: Response) => void = () => {};
  const api = mockApi({
    "GET /api/profiles": () => json({ dir: "/d", profiles: [] }),
    "GET /api/tasks?": () => json({ tasks: [], nextCursor: null }),
    "GET /api/agents?": () => json({ agents: [], more: false, running: { count: 0 } }),
    "POST /api/profiles": () =>
      new Promise<Response>((r) => {
        release = r;
      }),
  });
  return { api, release: (r: Response) => release(r) };
}
async function fill(text: string) {
  const d = await screen.findByRole("dialog", { name: "New profile" });
  await userEvent.type(await within(d).findByLabelText("Display name"), text);
  await userEvent.type(within(d).getByLabelText("Description"), "Leads.");
  await userEvent.click(within(d).getByRole("button", { name: "Create profile" }));
}

test("stacked: success hands the name to the parent and closes only the child", async () => {
  const { release } = base();
  renderApp("/tasks", alice);
  await screen.findByRole("heading", { level: 1, name: "Tasks", hidden: true });
  const onDone = vi.fn();
  act(() => openSheet({ kind: "new-task" }));
  await screen.findByRole("dialog", { name: "New task" });
  act(() => openChildSheet(STACKED, onDone));
  await fill("Lead");
  release(json(detail("lead"), 201));
  await waitFor(() => expect(onDone).toHaveBeenCalledWith("lead"));
  expect(getSheetState().child).toBeUndefined();
  expect(getSheetState().parent?.kind).toBe("new-task");
  expect(hasDraft("new-profile")).toBe(false);
});

test("a late success toasts Open, does not navigate, and clears the draft when nothing reopened", async () => {
  const { release } = base();
  const { router } = renderApp("/profiles", alice);
  await screen.findByRole("heading", { level: 1, name: "Profiles" });
  act(() => openSheet(EDITOR));
  await fill("Lead");
  act(() => closeSheet());
  release(json(detail("lead"), 201));
  await waitFor(() => expect(notify).toHaveBeenCalled());
  const toast = vi.mocked(notify).mock.calls[0]?.[0];
  expect(toast?.text).toBe("Created lead.");
  expect(router.state.location.pathname).toBe("/profiles");
  expect(hasDraft("new-profile")).toBe(false);
  await act(async () => toast?.action?.run());
  await waitFor(() => expect(router.state.location.pathname).toBe("/profiles/lead"));
});

test("a late success over a New profile reopened on the sent values clears the draft and closes it", async () => {
  const { api, release } = base();
  renderApp("/profiles", alice);
  await screen.findByRole("heading", { level: 1, name: "Profiles" });
  act(() => openSheet(EDITOR));
  await fill("Lead");
  act(() => closeSheet());
  act(() => openSheet(EDITOR));
  const d = await screen.findByRole("dialog", { name: "New profile" });
  expect(await within(d).findByLabelText("Display name")).toHaveValue("Lead");
  release(json(detail("lead"), 201));
  await waitFor(() =>
    expect(notify).toHaveBeenCalledWith({
      text: "Created lead.",
      action: { label: "Open", run: expect.any(Function) },
    }),
  );
  expect(hasDraft("new-profile")).toBe(false);
  // The form holding the created values closes instead of inviting a second Create (as lead-2).
  await waitFor(() => expect(screen.queryByRole("dialog", { name: "New profile" })).toBeNull());
  expect(api.calls.filter((c) => c.method === "POST")).toHaveLength(1);
});

test("a late success keeps edits made in a reopened New profile", async () => {
  const { release } = base();
  renderApp("/profiles", alice);
  await screen.findByRole("heading", { level: 1, name: "Profiles" });
  act(() => openSheet(EDITOR));
  await fill("Lead");
  act(() => closeSheet());
  act(() => openSheet(EDITOR));
  const d = await screen.findByRole("dialog", { name: "New profile" });
  await userEvent.type(await within(d).findByLabelText("Display name"), "er");
  release(json(detail("lead"), 201));
  await waitFor(() => expect(notify).toHaveBeenCalled());
  expect(hasDraft("new-profile")).toBe(true);
  expect(within(d).getByLabelText("Display name")).toHaveValue("Leader");
  expect(screen.getByRole("dialog", { name: "New profile" })).toBeInTheDocument();
});

test("a result landing after a sign-out neither toasts nor touches the next user's draft", async () => {
  const { release } = base();
  renderApp("/profiles", alice);
  await screen.findByRole("heading", { level: 1, name: "Profiles" });
  act(() => openSheet(EDITOR));
  await fill("Lead");
  act(() => closeSheet());
  act(() => resetDrafts());
  // The next user types the same values: the late success must not take them for the sent draft.
  act(() => openSheet(EDITOR));
  const d = await screen.findByRole("dialog", { name: "New profile" });
  await userEvent.type(await within(d).findByLabelText("Display name"), "Lead");
  release(json(detail("lead"), 201));
  await act(async () => {
    await new Promise((r) => setTimeout(r, 50));
  });
  expect(notify).not.toHaveBeenCalled();
  expect(hasDraft("new-profile")).toBe(true);
  expect(screen.getByRole("dialog", { name: "New profile" })).toBeInTheDocument();
});

test("a failure landing after a sign-out doesn't toast", async () => {
  const { release } = base();
  renderApp("/profiles", alice);
  await screen.findByRole("heading", { level: 1, name: "Profiles" });
  act(() => openSheet(EDITOR));
  await fill("Lead");
  act(() => closeSheet());
  act(() => resetDrafts());
  release(json({ error: { code: "boom", message: "Disk full." } }, 500));
  await act(async () => {
    await new Promise((r) => setTimeout(r, 50));
  });
  expect(notify).not.toHaveBeenCalled();
});
