import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { fromFrame, msg, post, resetDb, setupShell, workspace } from "~/test-shell.tsx";

beforeEach(resetDb);

const A = workspace("a.example", 0);
const B = workspace("b.example", 1);
const C = workspace("c.example", 2);

const tile = (name: RegExp | string) => screen.getByRole("button", { name });
const toolbar = () => screen.getByRole("toolbar", { name: "Workspaces" });

async function setupRail(url = "/w/a.example/", list = [A, B, C]) {
  const shell = await setupShell(url, list);
  return shell;
}

async function reportUnread(w: typeof A, count: number) {
  post(msg("ready", { contract: { version: 1, min: 1 } }), fromFrame(w));
  post(msg("unread", { count }), fromFrame(w));
}

describe("the rail", () => {
  test("it is a vertical toolbar, and first run has none", async () => {
    await setupRail();
    expect(toolbar()).toHaveAttribute("aria-orientation", "vertical");
  });

  test("first run draws no rail", async () => {
    await setupShell("/", []);
    expect(screen.queryByRole("toolbar")).toBeNull();
  });

  test("the selected workspace is marked current", async () => {
    await setupRail("/w/b.example/");
    expect(tile(/Team b\.example/)).toHaveAttribute("aria-current", "page");
    expect(tile(/Team a\.example/)).not.toHaveAttribute("aria-current");
  });

  test("unread shows a capped count", async () => {
    await setupRail();
    await reportUnread(A, 120);
    expect(await screen.findByText("99+")).toBeInTheDocument();
  });

  test("a muted workspace shows no number", async () => {
    await setupRail("/w/a.example/", [workspace("a.example", 0, { muted: true }), B, C]);
    await reportUnread(A, 4);
    await waitFor(() => expect(tile(/Team a\.example/)).toHaveAccessibleName(/Muted/));
    expect(screen.queryByText("4")).toBeNull();
    expect(tile(/Team a\.example/).getAttribute("aria-label")).not.toMatch(/unread/);
  });

  test("an unreachable workspace is marked and says why", async () => {
    const { value } = await setupRail();
    await act(async () => {
      await value().actions.recheck("a.example");
    });
    // The rail's tile (on a phone the header's button names the workspace too).
    expect(within(toolbar()).getByRole("button", { name: /Team a\.example/ })).toHaveAccessibleName(
      "Team a.example, Can't reach it",
    );
  });

  test("the pending add is a last tile before the add tile", async () => {
    const { value } = await setupRail();
    await act(async () => {
      await value().actions.add({
        ok: true,
        host: "n.example",
        origin: "https://n.example",
        info: {
          contract: { version: 1, min: 1 },
          server: { version: "1.0.0" },
          origin: "https://n.example",
          team: { name: "New team", iconUrl: null, maskableIconUrl: null },
          push: { key: "k" },
          allowed: true,
          apps: { origins: [] },
        },
        v: 1,
      } as never);
    });
    const names = within(toolbar())
      .getAllByRole("button")
      .map((b) => b.getAttribute("aria-label"));
    expect(names.slice(0, 4)).toEqual([
      "Team a.example",
      "Team b.example",
      "Team c.example",
      "New team",
    ]);
    expect(within(toolbar()).getByRole("link", { name: "Add a server" })).toHaveAttribute(
      "href",
      "/add",
    );
  });

  test("arrow keys move focus along the rail and Enter opens", async () => {
    const { history } = await setupRail();
    const user = userEvent.setup();
    await act(async () => tile(/Team a\.example/).focus());
    await user.keyboard("{ArrowDown}");
    expect(tile(/Team b\.example/)).toHaveFocus();
    await user.keyboard("{ArrowDown}{ArrowDown}");
    expect(screen.getByRole("link", { name: "Add a server" })).toHaveFocus();
    await user.keyboard("{End}");
    expect(screen.getByRole("button", { name: "App settings" })).toHaveFocus();
    await user.keyboard("{Home}{ArrowDown}{Enter}");
    await waitFor(() => expect(history.location.pathname).toBe("/w/b.example/"));
    expect(tile(/Team b\.example/)).toHaveAttribute("aria-current", "page");
  });

  test("the rail is one tab stop", async () => {
    await setupRail();
    const stops = within(toolbar())
      .getAllByRole("button")
      .concat(within(toolbar()).getAllByRole("link"))
      .filter((el) => el.tabIndex === 0);
    expect(stops).toHaveLength(1);
    expect(stops[0]).toBe(tile(/Team a\.example/));
  });

  test("choosing a tile moves focus into the frame", async () => {
    await setupRail();
    const user = userEvent.setup();
    await user.click(tile(/Team b\.example/));
    await waitFor(() => expect(screen.getByTitle("Team b.example")).toHaveFocus());
  });

  test("F6 moves between the rail and the frame", async () => {
    await setupRail();
    const user = userEvent.setup();
    await act(async () => tile(/Team a\.example/).focus());
    await user.keyboard("{F6}");
    expect(screen.getByTitle("Team a.example")).toHaveFocus();
    // Focus is in the frame (the browser's), so the shell's own key listener sees nothing from it; from the page it returns.
    (document.activeElement as HTMLElement).blur();
    fireEvent.keyDown(document.body, { key: "F6" });
    expect(tile(/Team a\.example/)).toHaveFocus();
  });

  test("with a state panel over the workspace, Skip to workspace and F6 land on the frames area", async () => {
    const { value } = await setupRail();
    await act(async () => {
      await value().actions.recheck("a.example");
    });
    await waitFor(() => expect(screen.getByTitle("Team a.example")).toHaveAttribute("inert"));
    const user = userEvent.setup();
    await user.tab();
    expect(screen.getByRole("link", { name: "Skip to workspace" })).toHaveFocus();
    await user.keyboard("{Enter}");
    expect(document.activeElement).toBe(document.getElementById("workspace"));
    await act(async () =>
      within(toolbar())
        .getByRole("button", { name: /Team a\.example/ })
        .focus(),
    );
    await user.keyboard("{F6}");
    expect(document.activeElement).toBe(document.getElementById("workspace"));
  });

  test("a visually hidden link comes first and skips to the workspace", async () => {
    await setupRail();
    const user = userEvent.setup();
    await user.tab();
    const skip = screen.getByRole("link", { name: "Skip to workspace" });
    expect(skip).toHaveFocus();
    await user.keyboard("{Enter}");
    expect(screen.getByTitle("Team a.example")).toHaveFocus();
  });

  test("the tooltip repeats the host only when names repeat", async () => {
    await setupRail("/w/a.example/", [A, workspace("b.example", 1, { name: A.name }), C]);
    await act(async () => tile(/Team c\.example/).focus());
    let tip = await screen.findByRole("tooltip");
    expect(tip).toHaveTextContent("Team c.example");
    expect(tip).not.toHaveTextContent("c.example Team");
    expect(tip.textContent).toBe("Team c.example");
    await act(async () => (document.activeElement as HTMLElement).blur());
    await act(async () => screen.getAllByRole("button", { name: /Team a\.example/ })[1]?.focus());
    tip = await screen.findByRole("tooltip");
    expect(tip.textContent).toBe("Team a.exampleb.example");
  });
});

describe("the workspace menu on the rail", () => {
  const open = async (name: RegExp) => {
    fireEvent.contextMenu(tile(name));
    return screen.findByRole("menu");
  };

  test("a workspace without a live frame has no Reload", async () => {
    await setupRail("/w/a.example/", [A, B, C]);
    const menu = await open(/Team b\.example/);
    expect(within(menu).queryByRole("menuitem", { name: "Reload" })).toBeNull();
  });

  test("it opens to the right of the rail, beside the tile", async () => {
    await setupRail();
    const menu = await open(/Team a\.example/);
    expect(menu).toHaveAttribute("data-side", "right");
    expect(menu).toHaveAttribute("data-align", "start");
  });

  test("right click opens it, in the design's order", async () => {
    await setupRail("/w/a.example/", [A, B, C]);
    // Only a live frame (the current workspace's) has something to reload.
    const menu = await open(/Team a\.example/);
    expect(
      within(menu)
        .getAllByRole("menuitem")
        .map((i) => i.textContent),
    ).toEqual([
      "Mute notifications",
      "Reload",
      "Open in its own tab",
      "Move down",
      "Sign out of Team a.example",
      "Remove Team a.example…",
    ]);
  });

  test("the Menu key and Shift+F10 open it", async () => {
    await setupRail();
    await act(async () => tile(/Team b\.example/).focus());
    fireEvent.keyDown(tile(/Team b\.example/), { key: "ContextMenu" });
    expect(await screen.findByRole("menu")).toBeInTheDocument();
    fireEvent.keyDown(screen.getByRole("menu"), { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
    await waitFor(() => expect(tile(/Team b\.example/)).toHaveFocus());
    fireEvent.keyDown(tile(/Team b\.example/), { key: "F10", shiftKey: true });
    expect(await screen.findByRole("menu")).toBeInTheDocument();
  });

  test("Move up is absent on the first workspace and Move down on the last", async () => {
    await setupRail();
    let menu = await open(/Team a\.example/);
    expect(within(menu).queryByRole("menuitem", { name: "Move up" })).toBeNull();
    expect(within(menu).getByRole("menuitem", { name: "Move down" })).toBeInTheDocument();
    fireEvent.keyDown(menu, { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
    menu = await open(/Team c\.example/);
    expect(within(menu).queryByRole("menuitem", { name: "Move down" })).toBeNull();
  });

  test("Move down reorders the rail", async () => {
    const { store } = await setupRail();
    const menu = await open(/Team a\.example/);
    await userEvent.setup().click(within(menu).getByRole("menuitem", { name: "Move down" }));
    await waitFor(async () =>
      expect((await store.list()).sort((x, y) => x.order - y.order).map((w) => w.host)).toEqual([
        "b.example",
        "a.example",
        "c.example",
      ]),
    );
    const labels = within(toolbar())
      .getAllByRole("button")
      .slice(0, 3)
      .map((b) => b.getAttribute("aria-label"));
    expect(labels).toEqual(["Team b.example", "Team a.example", "Team c.example"]);
  });

  test("Mute becomes Unmute and stores it", async () => {
    const { store } = await setupRail();
    const user = userEvent.setup();
    await user.click(
      within(await open(/Team a\.example/)).getByRole("menuitem", { name: "Mute notifications" }),
    );
    await waitFor(async () =>
      expect((await store.list()).find((w) => w.host === "a.example")?.muted).toBe(true),
    );
    expect(
      within(await open(/Team a\.example/)).getByRole("menuitem", { name: "Unmute notifications" }),
    ).toBeInTheDocument();
  });

  test("Open in its own tab is a link to the origin that can't see the shell", async () => {
    await setupRail();
    const link = within(await open(/Team a\.example/)).getByRole("menuitem", {
      name: "Open in its own tab",
    });
    expect(link).toHaveAttribute("href", "https://a.example");
    expect(link).toHaveAttribute("target", "_blank");
    expect(link.getAttribute("rel")).toContain("noopener");
  });

  test("Reload loads the frame again", async () => {
    await setupRail();
    const before = screen.getByTitle("Team a.example");
    const user = userEvent.setup();
    await user.click(
      within(await open(/Team a\.example/)).getByRole("menuitem", { name: "Reload" }),
    );
    await waitFor(() => expect(screen.getByTitle("Team a.example")).not.toBe(before));
  });

  test("Remove asks first, removes on confirm, and the next workspace opens", async () => {
    const { store, history } = await setupRail();
    const user = userEvent.setup();
    await user.click(
      within(await open(/Team a\.example/)).getByRole("menuitem", {
        name: "Remove Team a.example…",
      }),
    );
    const dialog = await screen.findByRole("alertdialog");
    expect(within(dialog).getByText("Remove Team a.example from this app?")).toBeInTheDocument();
    expect(
      within(dialog).getByText(
        "You'll be signed out here and stop getting its notifications. Nothing changes on the server, and you can add it again.",
      ),
    ).toBeInTheDocument();
    // Not removed yet.
    expect((await store.list()).map((w) => w.host)).toContain("a.example");
    await user.click(within(dialog).getByRole("button", { name: "Remove Team a.example" }));
    await waitFor(async () =>
      expect((await store.list()).map((w) => w.host)).not.toContain("a.example"),
    );
    await waitFor(() => expect(history.location.pathname).toBe("/w/b.example/"));
    expect(screen.queryByRole("button", { name: /Team a\.example/ })).toBeNull();
  });

  test("the Remove button is the primary one, not crimson, and Cancel has focus", async () => {
    await setupRail();
    const user = userEvent.setup();
    await user.click(
      within(await open(/Team a\.example/)).getByRole("menuitem", {
        name: "Remove Team a.example…",
      }),
    );
    const dialog = await screen.findByRole("alertdialog");
    const remove = within(dialog).getByRole("button", { name: "Remove Team a.example" });
    expect(remove.className).toContain("bg-primary");
    expect(remove.className).not.toContain("bg-destructive");
    expect(within(dialog).getByRole("button", { name: "Cancel" })).toHaveFocus();
  });

  test("the dialog outlives the tile until the removal is done, then focus goes to the workspace now shown", async () => {
    const { value, history } = await setupRail();
    const user = userEvent.setup();
    await user.click(
      within(await open(/Team a\.example/)).getByRole("menuitem", {
        name: "Remove Team a.example…",
      }),
    );
    const dialog = await screen.findByRole("alertdialog");
    await user.click(within(dialog).getByRole("button", { name: "Remove Team a.example" }));
    // The record is gone at once, its tile with it; the dialog is not.
    await waitFor(() =>
      expect(value().state.workspaces.map((w) => w.host)).toEqual(["b.example", "c.example"]),
    );
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    expect(history.location.pathname).toBe("/w/b.example/");
    const active = document.activeElement;
    expect(active === screen.getByTitle("Team b.example") || active?.id === "workspace").toBe(true);
  });

  test("removing the last workspace leaves focus on the frames area", async () => {
    await setupRail("/w/a.example/", [A]);
    const user = userEvent.setup();
    await user.click(
      within(await open(/Team a\.example/)).getByRole("menuitem", {
        name: "Remove Team a.example…",
      }),
    );
    await user.click(
      within(await screen.findByRole("alertdialog")).getByRole("button", {
        name: "Remove Team a.example",
      }),
    );
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    expect(document.activeElement).toBe(document.getElementById("workspace"));
  });

  test("Cancel returns focus to the tile", async () => {
    await setupRail();
    const user = userEvent.setup();
    await user.click(
      within(await open(/Team a\.example/)).getByRole("menuitem", {
        name: "Remove Team a.example…",
      }),
    );
    await user.click(
      within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Cancel" }),
    );
    await waitFor(() => expect(tile(/Team a\.example/)).toHaveFocus());
  });

  test("Cancel keeps the workspace", async () => {
    const { store } = await setupRail();
    const user = userEvent.setup();
    await user.click(
      within(await open(/Team a\.example/)).getByRole("menuitem", {
        name: "Remove Team a.example…",
      }),
    );
    await user.click(
      within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Cancel" }),
    );
    expect((await store.list()).map((w) => w.host)).toContain("a.example");
  });

  test("Sign out of a workspace keeps it in the rail", async () => {
    const { store } = await setupRail("/w/a.example/", [
      workspace("a.example", 0, { token: "t" }),
      B,
    ]);
    const user = userEvent.setup();
    await user.click(
      within(await open(/Team a\.example/)).getByRole("menuitem", {
        name: "Sign out of Team a.example",
      }),
    );
    await waitFor(async () =>
      expect((await store.list()).find((w) => w.host === "a.example")?.token).toBeNull(),
    );
    expect(tile(/Team a\.example/)).toBeInTheDocument();
  });
});

describe("long-press on a tile (touch)", () => {
  const touch = (x: number, y: number) => ({
    pointerType: "touch",
    clientX: x,
    clientY: y,
    pointerId: 1,
  });

  afterEach(() => {
    vi.useRealTimers();
    // Ends the lift guard a long-press arms, so it can't reach the next test.
    fireEvent.pointerDown(document.body, { pointerType: "touch", pointerId: 99 });
  });

  test("holding a tile opens its menu at the press point, and the lift doesn't open the workspace", async () => {
    const { history } = await setupRail();
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
    const b = tile(/Team b\.example/);
    fireEvent.pointerDown(b, touch(30, 120));
    act(() => void vi.advanceTimersByTime(500));
    const menu = screen.getByRole("menu");
    expect(
      within(menu).getByRole("menuitem", { name: "Sign out of Team b.example" }),
    ).toBeVisible();
    // The stand-in the menu hangs from sits at the press point.
    const standIn = document.querySelector<HTMLElement>("[data-menu-stand-in]");
    expect(standIn?.style.left).toBe("30px");
    expect(standIn?.style.top).toBe("120px");
    fireEvent.pointerUp(b, touch(30, 120));
    fireEvent.click(b);
    expect(history.location.pathname).toBe("/w/a.example/");
  });

  test("a short tap opens the workspace, not the menu", async () => {
    const { history } = await setupRail();
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
    const b = tile(/Team b\.example/);
    fireEvent.pointerDown(b, touch(30, 120));
    act(() => void vi.advanceTimersByTime(200));
    fireEvent.pointerUp(b, touch(30, 120));
    fireEvent.click(b);
    act(() => void vi.advanceTimersByTime(600));
    expect(screen.queryByRole("menu")).toBeNull();
    expect(history.location.pathname).toBe("/w/b.example/");
  });

  test("a mouse held down is not a long-press", async () => {
    await setupRail();
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
    fireEvent.pointerDown(tile(/Team b\.example/), { pointerType: "mouse", pointerId: 1 });
    act(() => void vi.advanceTimersByTime(800));
    expect(screen.queryByRole("menu")).toBeNull();
  });
});
