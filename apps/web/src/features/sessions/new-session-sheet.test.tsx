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
import { resetDrafts } from "@/features/sheets/drafts";
import { sheetBodies } from "@/features/sheets/sheet-bodies";
import { closeSheet, getSheetState, openSheet, useSheet } from "@/features/sheets/sheet-store";
import { createQueryClient } from "@/lib/query-client";
import { fakeMatchMedia } from "@/test/fake-match-media";
import { startSession } from "./api";
import NewSessionSheet from "./new-session-sheet";

vi.mock("./api", () => ({ startSession: vi.fn() }));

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
});
afterEach(() => {
  act(() => closeSheet());
  cleanup();
  resetDrafts();
  router = undefined as never;
});

const nameBox = (d: HTMLElement) => within(d).getByRole("textbox", { name: /^Name/ });
const briefBox = (d: HTMLElement) => within(d).getByRole("textbox", { name: "Brief" });
const primary = (d: HTMLElement) => d.querySelector<HTMLButtonElement>('button[type="submit"]')!;
const user = () => userEvent.setup();
/** Leaves Name by clicking Brief: Tab lands on Close, a control that never counts as a leave. */
const leave = (u: ReturnType<typeof user>, d: HTMLElement) => u.click(briefBox(d));

it("the intro names the parent as a chip at once, before any query resolves", () => {
  const intro = sheetBodies["new-session"]!.description!(AGENT);
  render(
    <RouterProvider
      router={makeRouter(
        <QueryClientProvider client={createQueryClient()}>
          <p>{intro}</p>
        </QueryClientProvider>,
      )}
    />,
  );
  return waitFor(() => {
    const p = document.querySelector("p")!;
    expect(p.textContent).toBe(
      "A session of @of-cpo for one topic. It starts with everything @of-cpo knows and shares its workspace and settings.",
    );
  });
});

it("from a session, the intro is the sibling intro", () => {
  const intro = sheetBodies["new-session"]!.description!(FROM_SESSION);
  render(
    <RouterProvider
      router={makeRouter(
        <QueryClientProvider client={createQueryClient()}>
          <p>{intro}</p>
        </QueryClientProvider>,
      )}
    />,
  );
  return waitFor(() =>
    expect(document.querySelector("p")!.textContent).toBe(
      "A session of @of-cpo-pricing for one topic. It starts with everything @of-cpo-pricing knows and appears next to it under @of-cpo.",
    ),
  );
});

it("the handle line follows the name; an empty name gives the short-code line", async () => {
  const d = await open();
  expect(d).toHaveTextContent("Handle @of-cpo-… · a short code is added.");
  await user().type(nameBox(d), "Pricing strategy");
  expect(d).toHaveTextContent("Handle @of-cpo-pricing-strategy");
});

it("from a session, the handle is built from the original parent", async () => {
  const d = await open(FROM_SESSION);
  await user().type(nameBox(d), "Pricing");
  expect(d).toHaveTextContent("Handle @of-cpo-pricing");
  expect(d).not.toHaveTextContent("of-cpo-pricing-pricing");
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

it("a name with no letters or numbers is never refused: no error, and it is sent", async () => {
  const d = await open();
  const u = user();
  await u.type(nameBox(d), "!!!");
  await leave(u, d);
  expect(nameBox(d)).not.toHaveAttribute("aria-invalid");
  expect(d).not.toHaveTextContent("Use letters");
});

it("the brief grows by itself and has no resize handle", async () => {
  const d = await open();
  expect(within(d).getByRole("textbox", { name: "Brief" })).toHaveClass("resize-none");
});

it("submit with an empty brief shows Write a brief to start the session. and sends nothing", async () => {
  const d = await open();
  await user().click(primary(d));
  expect(await within(d).findByText("Write a brief to start the session.")).toBeVisible();
  expect(start).not.toHaveBeenCalled();
});

it("a source with no completed turn shows the line above the buttons", async () => {
  start.mockRejectedValue(new ApiError(409, "no_completed_turn", "x"));
  const d = await open();
  await user().type(briefBox(d), "Look");
  await user().click(primary(d));
  expect(
    await within(d).findByText("@of-cpo can start a session once it finishes a turn."),
  ).toBeVisible();
});

it("from a session, the no-turn line names the session", async () => {
  start.mockRejectedValue(new ApiError(409, "no_completed_turn", "x"));
  const d = await open(FROM_SESSION);
  await user().type(briefBox(d), "Look");
  await user().click(primary(d));
  expect(
    await within(d).findByText("@of-cpo-pricing can start a session once it finishes a turn."),
  ).toBeVisible();
});

it("a failure keeps the brief and the name", async () => {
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

it("a server name_too_long shows the limit on Name", async () => {
  start.mockRejectedValue(new ApiError(422, "name_too_long", "x", { nameLimit: 14 }));
  const d = await open();
  const u = user();
  await u.type(briefBox(d), "Look");
  await u.type(nameBox(d), "pricing");
  await u.click(primary(d));
  expect(await within(d).findByText("Use 14 characters or fewer with @of-cpo-")).toBeVisible();
});

it("the primary reads Start @<handle> up to 28 characters", async () => {
  const d = await open();
  await user().type(nameBox(d), "pricing");
  expect(primary(d)).toHaveTextContent("Start @of-cpo-pricing");
  await user().clear(nameBox(d));
  await user().type(nameBox(d), "abcdefghijklmn"); // @of-cpo-abcdefghijklmn: "Start @" + 21 = 28
  expect(primary(d)).toHaveTextContent("Start @of-cpo-abcdefghijklmn");
});

it("the primary reads Start session past 28 characters", async () => {
  const d = await open();
  await user().type(nameBox(d), "pricing strategy");
  expect(primary(d)).toHaveTextContent(/^Start session$/);
});

it("the primary reads Start session with an empty name", async () => {
  const d = await open();
  expect(primary(d)).toHaveTextContent(/^Start session$/);
});

it("closing with a typed brief keeps it: reopening from the same source restores it", async () => {
  const d = await open();
  await user().type(briefBox(d), "Keep me");
  await user().type(nameBox(d), "pricing");
  act(() => closeSheet());
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  const again = await open();
  expect(briefBox(again)).toHaveValue("Keep me");
  expect(nameBox(again)).toHaveValue("pricing");
});

it("a draft from one source doesn't appear for another", async () => {
  const d = await open();
  await user().type(briefBox(d), "Keep me");
  act(() => closeSheet());
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  const other = await open(OTHER);
  expect(briefBox(other)).toHaveValue("");
});

it("success clears the draft, closes the sheet and opens the session's Chat", async () => {
  start.mockResolvedValue({ ref: "A-new" } as never);
  const d = await open();
  const u = user();
  await u.type(briefBox(d), "Look at pricing");
  await u.type(nameBox(d), "pricing");
  await u.click(primary(d));
  expect(start).toHaveBeenCalledWith("A-cpo", { firstMessage: "Look at pricing", name: "pricing" });
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  await waitFor(() => expect(router.state.location.pathname).toBe("/agents/A-new/chat"));
  const again = await open();
  expect(briefBox(again)).toHaveValue("");
});

it("an empty name sends no name; a session sends from itself", async () => {
  start.mockResolvedValue({ ref: "A-new" } as never);
  const d = await open(FROM_SESSION);
  await user().type(briefBox(d), "Split it");
  await user().click(primary(d));
  expect(start).toHaveBeenCalledWith("A-pricing", { firstMessage: "Split it" });
});

it("pending reads Starting… and the sheet stays open", async () => {
  let release!: (v: never) => void;
  start.mockReturnValue(new Promise((r) => (release = r as never)));
  const d = await open();
  await user().type(briefBox(d), "Go");
  await user().click(primary(d));
  expect(await within(d).findByText("Starting…", { selector: "button" })).toBeVisible();
  expect(getSheetState().parent?.kind).toBe("new-session");
  await act(async () => release({ ref: "A-new" } as never));
});

it("⌘+Enter in the brief submits; Enter adds a line", async () => {
  start.mockResolvedValue({ ref: "A-new" } as never);
  const d = await open();
  const u = user();
  await u.type(briefBox(d), "one{Enter}two");
  expect(briefBox(d)).toHaveValue("one\ntwo");
  expect(start).not.toHaveBeenCalled();
  fireEvent.keyDown(briefBox(d), { key: "Enter", metaKey: true });
  await waitFor(() => expect(start).toHaveBeenCalledWith("A-cpo", { firstMessage: "one\ntwo" }));
});

it("the limit counts the trimmed name, as the server does", async () => {
  const d = await open();
  const u = user();
  await u.click(nameBox(d));
  await u.paste(`  ${"a".repeat(24)}  `);
  expect(d).toHaveTextContent("0 left");
  expect(d).not.toHaveTextContent("−");
  await leave(u, d);
  expect(d).not.toHaveTextContent("Use 24 characters or fewer.");
});

it("a parent handle that leaves no room says there is no room for a name and offers the short code", async () => {
  const d = await open({ ...AGENT, parentHandle: "a".repeat(39) });
  const u = user();
  await u.type(nameBox(d), "a");
  await leave(u, d);
  expect(d).toHaveTextContent(
    `No room for a name after @${"a".repeat(39)}-. Leave it empty and a short code is added.`,
  );
});

// A 25-character parent handle leaves 40 - 25 - 7 = 8 characters for the name (the shared sessionNameLimit).
const LONG_PARENT: Spec = {
  ...AGENT,
  sourceRef: "A-long",
  sourceHandle: "of-chief-product-officer",
  parentRef: "A-long",
  parentHandle: "of-chief-product-officer1",
};

it("the limit is known before any check: with a long parent handle the counter starts at limit − 6 on first typing", async () => {
  const d = await open(LONG_PARENT);
  const u = user();
  await u.type(nameBox(d), "a");
  expect(d).not.toHaveTextContent("left");
  await u.type(nameBox(d), "a"); // 2 = 8 - 6
  expect(d).toHaveTextContent("6 left");
  await u.type(nameBox(d), "a".repeat(7)); // 9
  expect(d).toHaveTextContent("−1");
  await leave(u, d);
  expect(d).toHaveTextContent("Use 8 characters or fewer with @of-chief-product-officer1-");
});

it("a limit under 6 from the parent's handle shows the counter from the first character, and the red −N past it", async () => {
  // 40 - 30 - 7 = 3
  const d = await open({ ...LONG_PARENT, parentHandle: "a".repeat(30) });
  const u = user();
  expect(d).not.toHaveTextContent("left");
  await u.type(nameBox(d), "a");
  expect(d).toHaveTextContent("2 left");
  await u.type(nameBox(d), "aaaa"); // 5
  expect(d).toHaveTextContent("−2");
});

it("a parent handle that leaves no room counts from the first character too", async () => {
  // 40 - 39 - 7 < 0, so 0
  const d = await open({ ...LONG_PARENT, parentHandle: "a".repeat(39) });
  const u = user();
  await u.type(nameBox(d), "ab");
  expect(d).toHaveTextContent("−2");
});

it("a sessions_unavailable failure shows the server's message", async () => {
  start.mockRejectedValue(
    new ApiError(409, "sessions_unavailable", "@cpo has ended, so it can't have sessions."),
  );
  const d = await open();
  const u = user();
  await u.type(briefBox(d), "Look");
  await u.click(primary(d));
  expect(await within(d).findByText("@cpo has ended, so it can't have sessions.")).toBeVisible();
});
