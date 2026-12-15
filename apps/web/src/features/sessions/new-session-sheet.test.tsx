import { ApiError } from "@brownie/shared";
import { QueryClientProvider } from "@tanstack/react-query";
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  RouterProvider,
} from "@tanstack/react-router";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { Sheet, SheetContent, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { requestComposerFocus } from "@/features/session/session-commands";
import { resetDrafts } from "@/features/sheets/drafts";
import { closeSheet, getSheetState, openSheet, useSheet } from "@/features/sheets/sheet-store";
import { createQueryClient } from "@/lib/query-client";
import { fakeMatchMedia } from "@/test/fake-match-media";
import { agentSummary } from "@/test/session-fixtures";
import { startSession } from "./api";
import NewSessionSheet from "./new-session-sheet";

vi.mock("./api", () => ({ startSession: vi.fn() }));
vi.mock("@/features/session/session-commands", () => ({ requestComposerFocus: vi.fn() }));

type Spec = {
  kind: "new-session";
  sourceRef: string;
  sourceHandle: string;
  parentRef: string;
  parentHandle: string;
};
const AGENT: Spec = {
  kind: "new-session",
  sourceRef: "A-cpo",
  sourceHandle: "of-cpo",
  parentRef: "A-cpo",
  parentHandle: "of-cpo",
};
const FROM_SESSION: Spec = {
  kind: "new-session",
  sourceRef: "A-pricing",
  sourceHandle: "of-cpo-pricing",
  parentRef: "A-cpo",
  parentHandle: "of-cpo",
};
const OTHER: Spec = {
  ...AGENT,
  sourceRef: "A-other",
  sourceHandle: "of-other",
  parentRef: "A-other",
  parentHandle: "of-other",
};

const start = vi.mocked(startSession);
const focusComposer = vi.mocked(requestComposerFocus);
/** Whether main has finished a turn, as the cached agent list says. */
let canStart = true;
let router: ReturnType<typeof makeRouter>;

function makeRouter(ui: ReactNode) {
  const root = createRootRoute({ component: () => ui });
  const stub = (path: string) =>
    createRoute({ getParentRoute: () => root, path, component: () => null });
  return createRouter({
    routeTree: root.addChildren([stub("/"), stub("/agents/$ref/chat")]),
    history: createMemoryHistory({ initialEntries: ["/"] }),
  });
}

/** The host's job, in miniature: the sheet is open while the store says so, and `close` closes it. */
function Host() {
  const { parent } = useSheet();
  if (!parent || parent.kind !== "new-session") return null;
  return (
    <Sheet open onOpenChange={(o) => !o && closeSheet()}>
      <SheetContent>
        <SheetHeader>
          <SheetTitle>New session</SheetTitle>
        </SheetHeader>
        <NewSessionSheet key={parent.id} spec={parent} sheetId={parent.id} close={closeSheet} />
      </SheetContent>
    </Sheet>
  );
}

async function open(spec: Spec = AGENT) {
  if (!router) {
    const qc = createQueryClient({ queries: { retry: false } });
    // Main's row, as the agent list has it; the sheet reads `canStartFromMain` from it.
    qc.setQueryData(
      ["agents", "exclude"],
      [spec, AGENT, OTHER, LONG_PARENT].map((s) =>
        agentSummary({ ref: s.parentRef, handle: s.parentHandle, canStartFromMain: canStart }),
      ),
    );
    router = makeRouter(
      <QueryClientProvider client={qc}>
        <Host />
      </QueryClientProvider>,
    );
    render(<RouterProvider router={router} />);
    await act(async () => {
      await router.load();
    });
  }
  act(() => openSheet(spec));
  return screen.findByRole("dialog", { name: "New session" });
}

beforeEach(() => {
  fakeMatchMedia.install(false);
  start.mockReset();
  focusComposer.mockReset();
  canStart = true;
});
afterEach(() => {
  act(() => closeSheet());
  cleanup();
  resetDrafts();
  router = undefined as never;
});

const nameBox = (d: HTMLElement) => within(d).getByRole("textbox", { name: /^Name/ });
const briefBox = (d: HTMLElement) => within(d).getByRole("textbox", { name: /^First message/ });
const fromMain = (d: HTMLElement) => within(d).getByRole("radio", { name: "From main" });
const empty = (d: HTMLElement) => within(d).getByRole("radio", { name: "Empty" });
const primary = (d: HTMLElement) => d.querySelector<HTMLButtonElement>('button[type="submit"]')!;
const user = () => userEvent.setup();
/** Leaves Name by clicking Brief: Tab lands on Close, a control that never counts as a leave. */
const leave = (u: ReturnType<typeof user>, d: HTMLElement) => u.click(briefBox(d));

// A 25-character parent handle leaves 40 - 25 - 7 = 8 characters for the name (the shared sessionNameLimit).
const LONG_PARENT: Spec = {
  ...AGENT,
  sourceRef: "A-long",
  sourceHandle: "of-chief-product-officer",
  parentRef: "A-long",
  parentHandle: "of-chief-product-officer1",
};

it("nothing is required: Start session with empty fields posts from main", async () => {
  start.mockResolvedValue({ ref: "A-new" } as never);
  const d = await open();
  expect(primary(d)).toHaveTextContent(/^Start session$/);
  expect(fromMain(d)).toBeChecked();
  await user().click(primary(d));
  expect(start).toHaveBeenCalledWith("A-cpo", { from: "main" });
  await waitFor(() => expect(router.state.location.pathname).toBe("/agents/A-new/chat"));
  expect(screen.queryByRole("dialog")).toBeNull();
});

it("From main's note follows the choice; Empty changes the note and posts from empty", async () => {
  start.mockResolvedValue({ ref: "A-new" } as never);
  const d = await open();
  expect(d).toHaveTextContent("Starts with everything @of-cpo knows so far.");
  await user().click(empty(d));
  expect(d).toHaveTextContent("A fresh conversation. Same workspace and settings.");
  expect(d).not.toHaveTextContent("Starts with everything");
  await user().click(primary(d));
  expect(start).toHaveBeenCalledWith("A-cpo", { from: "empty" });
});

it("a fork failure offers Start empty instead and keeps the typed text", async () => {
  start.mockRejectedValueOnce(new ApiError(422, "fork_failed", "Couldn't start from main."));
  start.mockResolvedValue({ ref: "A-new" } as never);
  const d = await open();
  const u = user();
  await u.type(briefBox(d), "Look at pricing");
  await u.type(nameBox(d), "pricing");
  await u.click(primary(d));
  expect(await within(d).findByText("Couldn't start from main.")).toBeVisible();
  await u.click(within(d).getByRole("button", { name: "Start empty instead" }));
  expect(empty(d)).toBeChecked();
  expect(empty(d)).toHaveFocus();
  expect(within(d).queryByText("Couldn't start from main.")).toBeNull();
  expect(briefBox(d)).toHaveValue("Look at pricing");
  expect(nameBox(d)).toHaveValue("pricing");
  await u.click(primary(d));
  expect(start).toHaveBeenLastCalledWith("A-cpo", {
    from: "empty",
    firstMessage: "Look at pricing",
    name: "pricing",
  });
});

it("a name of emoji only is accepted and the handle line reads @agent-…", async () => {
  start.mockResolvedValue({ ref: "A-new" } as never);
  const d = await open();
  const u = user();
  await u.type(nameBox(d), "🎉🎉");
  await leave(u, d);
  expect(nameBox(d)).not.toHaveAttribute("aria-invalid");
  expect(d).toHaveTextContent("Handle @of-cpo-… · ends in a short code.");
  await u.click(primary(d));
  expect(start).toHaveBeenCalledWith("A-cpo", { from: "main", name: "🎉🎉" });
});

it("the handle line ends in … and follows the name", async () => {
  const d = await open();
  expect(d).toHaveTextContent("Handle @of-cpo-… · ends in a short code.");
  await user().type(nameBox(d), "Pricing strategy");
  expect(d).toHaveTextContent("Handle @of-cpo-pricing-strategy-… · ends in a short code.");
});

it("from a session, the handle is built from the original agent", async () => {
  const d = await open(FROM_SESSION);
  await user().type(nameBox(d), "Pricing");
  expect(d).toHaveTextContent("Handle @of-cpo-pricing-… · ends in a short code.");
  expect(d).not.toHaveTextContent("of-cpo-pricing-pricing");
});

it("duplicate names aren't an error", async () => {
  start.mockResolvedValue({ ref: "A-new" } as never);
  const d = await open();
  const u = user();
  await u.type(nameBox(d), "pricing");
  await leave(u, d);
  await u.click(primary(d));
  expect(d).not.toHaveTextContent(/already a session|ended session|Restore it/);
  expect(start).toHaveBeenCalledWith("A-cpo", { from: "main", name: "pricing" });
});

it("before main's first finished turn, From main is disabled with its note and Empty still starts a session", async () => {
  canStart = false;
  start.mockResolvedValue({ ref: "A-new" } as never);
  const d = await open();
  expect(empty(d)).toBeChecked();
  expect(fromMain(d)).toHaveAttribute("aria-disabled", "true");
  expect(fromMain(d)).toHaveAccessibleDescription(
    "@of-cpo can start sessions from main once it finishes a turn.",
  );
  // The note is on the From main segment only: the control's own note is Empty's.
  expect(d).toHaveTextContent("A fresh conversation. Same workspace and settings.");
  await user().click(fromMain(d));
  expect(empty(d)).toBeChecked();
  await user().click(primary(d));
  expect(start).toHaveBeenCalledWith("A-cpo", { from: "empty" });
});

it("the first message's note follows its text", async () => {
  const d = await open();
  expect(d).toHaveTextContent("Leave it empty to write it in the session.");
  await user().type(briefBox(d), "Go");
  expect(d).toHaveTextContent("It starts working as soon as you start it.");
  expect(d).not.toHaveTextContent("Leave it empty");
});

it("the first message takes focus on open on a fine pointer, not on touch", async () => {
  const d = await open();
  await waitFor(() => expect(briefBox(d)).toHaveFocus());
  act(() => closeSheet());
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  fakeMatchMedia.install(false, { coarse: true });
  const again = await open(OTHER);
  expect(briefBox(again)).not.toHaveFocus();
});

it("the counter shows 6 left at 18 characters with the default limit", async () => {
  const d = await open();
  const u = user();
  await u.type(nameBox(d), "a".repeat(17));
  expect(d).not.toHaveTextContent("left");
  await u.type(nameBox(d), "a");
  expect(d).toHaveTextContent("6 left");
});

it("a 30-character paste is kept whole; the counter shows −6 and the error waits for blur", async () => {
  const d = await open();
  const u = user();
  await u.click(nameBox(d));
  await u.paste("a".repeat(30));
  expect(nameBox(d)).toHaveValue("a".repeat(30));
  expect(nameBox(d)).not.toHaveAttribute("maxlength");
  expect(d).toHaveTextContent("−6");
  expect(d).not.toHaveTextContent("Use 24 characters or fewer.");
  await leave(u, d);
  expect(d).toHaveTextContent("Use 24 characters or fewer.");
});

it("the limit counts the trimmed name, as the server does", async () => {
  const d = await open();
  const u = user();
  await u.click(nameBox(d));
  await u.paste(`  ${"a".repeat(24)}  `);
  expect(d).toHaveTextContent("0 left");
  await leave(u, d);
  expect(d).not.toHaveTextContent("Use 24 characters or fewer.");
});

it("a long agent handle shrinks the limit: the counter starts at limit − 6 and the error names the fit", async () => {
  const d = await open(LONG_PARENT);
  const u = user();
  await u.type(nameBox(d), "a");
  expect(d).not.toHaveTextContent("left");
  await u.type(nameBox(d), "a"); // 2 = 8 - 6
  expect(d).toHaveTextContent("6 left");
  await u.type(nameBox(d), "a".repeat(7)); // 9
  expect(d).toHaveTextContent("−1");
  await leave(u, d);
  expect(d).toHaveTextContent("Use 8 characters or fewer with @of-chief-product-officer1-…-k7x2m");
});

it("a limit under 6 shows the counter from the first character", async () => {
  const d = await open({ ...LONG_PARENT, parentHandle: "a".repeat(30) }); // 40 - 30 - 7 = 3
  const u = user();
  expect(d).not.toHaveTextContent("left");
  await u.type(nameBox(d), "a");
  expect(d).toHaveTextContent("2 left");
  await u.type(nameBox(d), "aaaa"); // 5
  expect(d).toHaveTextContent("−2");
});

it("an agent handle that leaves no room replaces the Name field with its sentence", async () => {
  const d = await open({ ...AGENT, parentHandle: "a".repeat(39) });
  expect(within(d).queryByRole("textbox", { name: /^Name/ })).toBeNull();
  expect(d).toHaveTextContent(
    `No room for a name after @${"a".repeat(39)}. It ends in a short code.`,
  );
});

it("a server name_too_long shows the limit on Name", async () => {
  start.mockRejectedValue(new ApiError(422, "name_too_long", "x", { limit: 14 }));
  const d = await open();
  const u = user();
  await u.type(nameBox(d), "pricing");
  await u.click(primary(d));
  expect(
    await within(d).findByText("Use 14 characters or fewer with @of-cpo-…-k7x2m"),
  ).toBeVisible();
});

it("a server refusal for no completed turn shows its sentence and switches to Empty", async () => {
  start.mockRejectedValue(
    new ApiError(
      409,
      "no_completed_turn",
      "@of-cpo can start sessions from main once it finishes a turn.",
    ),
  );
  const d = await open();
  await user().click(primary(d));
  expect(
    await within(d).findByText("@of-cpo can start sessions from main once it finishes a turn."),
  ).toBeVisible();
  expect(empty(d)).toBeChecked();
});

it("the Empty the server forced after no_completed_turn isn't saved: a reopened sheet starts from main again", async () => {
  start.mockRejectedValue(new ApiError(409, "no_completed_turn", "Not yet."));
  const d = await open();
  await user().click(primary(d));
  expect(await within(d).findByText("Not yet.")).toBeVisible();
  expect(empty(d)).toBeChecked();
  act(() => closeSheet());
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(fromMain(await open())).toBeChecked();
});

it("a failure keeps the text and the name", async () => {
  start.mockRejectedValue(new Error("offline"));
  const d = await open();
  const u = user();
  await u.type(briefBox(d), "Look at pricing");
  await u.type(nameBox(d), "pricing");
  await u.click(primary(d));
  expect(await within(d).findByText("Couldn't start the session. Try again.")).toBeVisible();
  expect(briefBox(d)).toHaveValue("Look at pricing");
  expect(nameBox(d)).toHaveValue("pricing");
  expect(primary(d)).not.toBeDisabled();
});

it("a sessions_unavailable failure shows the server's message", async () => {
  start.mockRejectedValue(
    new ApiError(409, "sessions_unavailable", "@cpo has ended, so it can't have sessions."),
  );
  const d = await open();
  await user().click(primary(d));
  expect(await within(d).findByText("@cpo has ended, so it can't have sessions.")).toBeVisible();
});

it("the first message has no resize handle", async () => {
  const d = await open();
  expect(briefBox(d)).toHaveClass("resize-none");
});

it("closing keeps the text, name and choice: reopening from the same source restores them", async () => {
  const d = await open();
  const u = user();
  await u.type(briefBox(d), "Keep me");
  await u.type(nameBox(d), "pricing");
  await u.click(empty(d));
  act(() => closeSheet());
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  const again = await open();
  expect(briefBox(again)).toHaveValue("Keep me");
  expect(nameBox(again)).toHaveValue("pricing");
  expect(empty(again)).toBeChecked();
});

it("a draft from one source doesn't appear for another", async () => {
  const d = await open();
  await user().type(briefBox(d), "Keep me");
  act(() => closeSheet());
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  const other = await open(OTHER);
  expect(briefBox(other)).toHaveValue("");
});

it("success with text sends it, clears the draft, closes and opens the session's Chat without moving focus", async () => {
  start.mockResolvedValue({ ref: "A-new" } as never);
  const d = await open();
  const u = user();
  await u.type(briefBox(d), "Look at pricing");
  await u.type(nameBox(d), "pricing");
  await u.click(primary(d));
  expect(start).toHaveBeenCalledWith("A-cpo", {
    from: "main",
    firstMessage: "Look at pricing",
    name: "pricing",
  });
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  await waitFor(() => expect(router.state.location.pathname).toBe("/agents/A-new/chat"));
  expect(focusComposer).not.toHaveBeenCalled();
  const again = await open();
  expect(briefBox(again)).toHaveValue("");
});

it("success without a first message focuses the composer", async () => {
  start.mockResolvedValue({ ref: "A-new" } as never);
  const d = await open();
  await user().click(primary(d));
  await waitFor(() => expect(focusComposer).toHaveBeenCalledWith("A-new"));
});

it("from a session, it posts to that session (the server finds the agent)", async () => {
  start.mockResolvedValue({ ref: "A-new" } as never);
  const d = await open(FROM_SESSION);
  await user().type(briefBox(d), "Split it");
  await user().click(primary(d));
  expect(start).toHaveBeenCalledWith("A-pricing", { from: "main", firstMessage: "Split it" });
});

it("pending reads Starting… and the sheet stays open", async () => {
  let release!: (v: never) => void;
  start.mockReturnValue(new Promise((r) => (release = r as never)));
  const d = await open();
  await user().click(primary(d));
  expect(await within(d).findByText("Starting…", { selector: "button" })).toBeVisible();
  expect(getSheetState().parent?.kind).toBe("new-session");
  await act(async () => release({ ref: "A-new" } as never));
});

it("⌘+Enter in the first message submits; Enter adds a line", async () => {
  start.mockResolvedValue({ ref: "A-new" } as never);
  const d = await open();
  const u = user();
  await u.type(briefBox(d), "one{Enter}two");
  expect(briefBox(d)).toHaveValue("one\ntwo");
  expect(start).not.toHaveBeenCalled();
  fireEvent.keyDown(briefBox(d), { key: "Enter", metaKey: true });
  await waitFor(() =>
    expect(start).toHaveBeenCalledWith("A-cpo", { from: "main", firstMessage: "one\ntwo" }),
  );
});
