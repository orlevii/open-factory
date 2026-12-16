import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, test, vi } from "vitest";
import {
  frameOf,
  fromFrame,
  msg,
  post,
  resetDb,
  setPhone,
  setupShell,
  workspace,
} from "~/test-shell.tsx";

beforeEach(resetDb);

const A = workspace("a.example", 0);
const B = workspace("b.example", 1);
const C = workspace("c.example", 2, { muted: true });

/** A phone on workspace `w`, its frame ready, and the frame asks for the switcher. */
async function openFromFrame(list = [A, B, C], at = "/w/a.example/", from = list[0] ?? A) {
  setPhone(true);
  const shell = await setupShell(at, list);
  post(msg("ready", { contract: { version: 1, min: 1 } }), fromFrame(from));
  post(msg("open-switcher"), fromFrame(from));
  return shell;
}
const drawer = () => screen.findByRole("dialog", { name: "Workspaces" });

describe("the switcher drawer", () => {
  test("it lists every workspace with the check on the current one", async () => {
    await openFromFrame();
    const d = within(await drawer());
    for (const w of [A, B, C])
      expect(d.getByRole("button", { name: new RegExp(`^${w.name}`) })).toBeVisible();
    const rows = d.getAllByRole("button", { name: /^Team / });
    expect(rows[0]).toHaveAttribute("aria-current", "true");
    expect(rows[0]?.querySelector(".lucide-check")).not.toBeNull();
    expect(rows[1]).not.toHaveAttribute("aria-current");
    expect(rows[1]?.querySelector(".lucide-check")).toBeNull();
  });

  test("unread shows at the right and caps at 99+; a muted workspace shows a BellOff instead", async () => {
    await openFromFrame([A, B, workspace("c.example", 2, { muted: true })]);
    post(msg("unread", { count: 250 }), fromFrame(A));
    const d = within(await drawer());
    expect(d.getByText("99+")).toBeVisible();
    expect(
      d.getByRole("button", { name: /^Team c\.example/ }).querySelector(".lucide-bell-off"),
    ).not.toBeNull();
    expect(
      d.getByRole("button", { name: /^Team b\.example/ }).querySelector(".lucide-bell-off"),
    ).toBeNull();
  });

  test("a muted workspace with unread still shows the BellOff, not a number", async () => {
    const { value } = await openFromFrame();
    await act(async () => {
      await value().actions.setMuted("a.example", true);
    });
    post(msg("unread", { count: 4 }), fromFrame(A));
    const d = within(await drawer());
    const row = d.getByRole("button", { name: /^Team a\.example/ });
    expect(row.querySelector(".lucide-bell-off")).not.toBeNull();
    expect(within(row).queryByText("4")).toBeNull();
  });

  test("the address line shows only when a name repeats, and the row is 64px then", async () => {
    await openFromFrame([A, workspace("b.example", 1, { name: "Team a.example" })]);
    const d = within(await drawer());
    expect(d.getByText("a.example")).toBeVisible();
    expect(d.getByText("b.example")).toBeVisible();
    const rows = d.getAllByRole("button", { name: /^Team a\.example/ });
    expect(rows[0]?.className).toContain("min-h-16");
  });

  test("a row is 56px without the address line", async () => {
    await openFromFrame();
    const d = within(await drawer());
    expect(d.getByRole("button", { name: /^Team b\.example/ }).className).toContain("min-h-14");
  });

  test("an attention state is named on its row", async () => {
    const { value } = await openFromFrame();
    await act(async () => {
      await value().actions.recheck("b.example");
    });
    const d = within(await drawer());
    expect(d.getByRole("button", { name: /^Team b\.example.*Can't reach it/ })).toBeVisible();
  });

  test("a muted row says so in its name, and the footer rows have 16px icons", async () => {
    await openFromFrame();
    const d = within(await drawer());
    expect(d.getByRole("button", { name: /^Team c\.example.*Muted/ })).toBeVisible();
    expect(d.getByRole("button", { name: /^Team b\.example/ })).not.toHaveAccessibleName(/Muted/);
    const rows = [
      d.getByRole("link", { name: "Add a server" }),
      d.getByRole("radiogroup", { name: "Theme" }),
      d.getByRole("link", { name: /^About/ }),
    ];
    for (const row of rows) {
      const icon = row.querySelector("svg");
      expect(icon).toHaveAttribute("aria-hidden", "true");
      expect(icon?.getAttribute("class")).toContain("size-4");
    }
  });

  test("tapping a row switches to it and closes the drawer, without remounting the frames", async () => {
    const { history, value } = await openFromFrame();
    const before = frameOf(A);
    await userEvent.click(within(await drawer()).getByRole("button", { name: /^Team b\.example/ }));
    await waitFor(() => expect(history.location.pathname).toBe("/w/b.example/"));
    await waitFor(() => expect(value().state.switcherOpen).toBe(false));
    expect(frameOf(A)).toBe(before);
    expect(frameOf(B)).toBeInTheDocument();
  });

  test("tapping the current workspace's row just closes", async () => {
    const { history, value } = await openFromFrame();
    await userEvent.click(within(await drawer()).getByRole("button", { name: /^Team a\.example/ }));
    await waitFor(() => expect(value().state.switcherOpen).toBe(false));
    expect(history.location.pathname).toBe("/w/a.example/");
  });

  test("each row has a 40px More actions button with the workspace menu", async () => {
    await openFromFrame();
    const d = within(await drawer());
    const more = d.getAllByRole("button", { name: /More actions/ });
    expect(more).toHaveLength(3);
    expect(more[0]?.className).toContain("size-10");
    await userEvent.click(more[1] as HTMLElement);
    expect(await screen.findByRole("button", { name: "Mute notifications" })).toBeInTheDocument();
  });

  test("growing to the rail's width closes it", async () => {
    let change: (() => void) | undefined;
    let phone = true;
    const real = window.matchMedia;
    vi.spyOn(window, "matchMedia").mockImplementation((q: string) =>
      q.includes("48rem")
        ? ({
            get matches() {
              return phone;
            },
            media: q,
            addEventListener: (_: string, fn: () => void) => {
              change = fn;
            },
            removeEventListener: () => {},
          } as unknown as MediaQueryList)
        : real(q),
    );
    const { value } = await openFromFrame();
    await drawer();
    expect(value().state.switcherOpen).toBe(true);
    phone = false;
    act(() => change?.());
    await waitFor(() => expect(value().state.switcherOpen).toBe(false));
    vi.restoreAllMocks();
  });

  test("Add a server links to /add and closes the drawer", async () => {
    const { history, value } = await openFromFrame();
    const link = within(await drawer()).getByRole("link", { name: "Add a server" });
    expect(link).toHaveAttribute("href", "/add");
    await userEvent.click(link);
    await waitFor(() => expect(history.location.pathname).toBe("/add"));
    await waitFor(() => expect(value().state.switcherOpen).toBe(false));
  });

  test("with one workspace it is the same, with one row", async () => {
    await openFromFrame([A]);
    const d = within(await drawer());
    expect(d.getAllByRole("button", { name: /^Team / })).toHaveLength(1);
    expect(d.getByRole("link", { name: "Add a server" })).toBeVisible();
  });
});

describe("open-switcher from a frame", () => {
  test("a workspace that is not on screen cannot open the drawer", async () => {
    setPhone(true);
    const { value } = await setupShell("/w/b.example/", [A, B]);
    post(msg("ready", { contract: { version: 1, min: 1 } }), fromFrame(B));
    act(() => value().actions.open("a.example"));
    // B's frame is still live (hidden) and is not the one on screen.
    post(msg("open-switcher"), fromFrame(B));
    await act(async () => {});
    expect(screen.queryByRole("dialog", { name: "Workspaces" })).toBeNull();
    expect(value().state.switcherOpen).toBe(false);
  });

  test("on a desktop width it is ignored: the rail is the switcher", async () => {
    await setupShell("/w/a.example/", [A, B]);
    post(msg("ready", { contract: { version: 1, min: 1 } }), fromFrame(A));
    post(msg("open-switcher"), fromFrame(A));
    await act(async () => {});
    expect(screen.queryByRole("dialog", { name: "Workspaces" })).toBeNull();
  });
});
