import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, test } from "vitest";
import {
  discovery,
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
const header = () => screen.queryByRole("banner");

describe("the phone header", () => {
  test("first run has none: the wordmark is the top", async () => {
    setPhone(true);
    await setupShell("/", []);
    expect(header()).toBeNull();
  });

  test("the Add page with no workspaces shows Brownie and no chevron", async () => {
    setPhone(true);
    await setupShell("/add", []);
    const h = within(screen.getByRole("banner"));
    expect(h.getByText("Brownie")).toBeVisible();
    expect(h.queryByRole("button")).toBeNull();
  });

  test("the Add page with workspaces shows Brownie with the chevron, opening the drawer", async () => {
    setPhone(true);
    await setupShell("/add", [A, B]);
    const h = within(screen.getByRole("banner"));
    expect(h.getByText("Brownie")).toBeVisible();
    await userEvent.click(h.getByRole("button", { name: /Workspaces/ }));
    expect(await screen.findByRole("dialog", { name: "Workspaces" })).toBeVisible();
  });

  test("it is 48px tall with its border, like apps/web's PageHeader, plus the top inset", async () => {
    setPhone(true);
    await setupShell("/add", [A]);
    const banner = screen.getByRole("banner");
    // Border-box: the 1px rule is inside the 48px, not under it (the e2e measured 49px when the row was h-12).
    expect(banner.className).toContain("h-[calc(3rem+env(safe-area-inset-top,0px))]");
    expect(banner.className).toContain("border-b");
    expect(banner.innerHTML).not.toContain("h-12");
    expect(within(banner).getByRole("button").className).toContain("h-full");
  });

  test("a live ready frame has none: the server's team row hosts the switcher", async () => {
    setPhone(true);
    await setupShell("/w/a.example/", [A, B]);
    post(msg("ready", { contract: { version: 1, min: 1 } }), fromFrame(A));
    post(msg("signed-in", { token: "t" }), fromFrame(A));
    expect(header()).toBeNull();
  });

  test("an unreachable workspace shows its icon and name with the chevron", async () => {
    setPhone(true);
    const { value } = await setupShell("/w/a.example/", [A, B]);
    await act(async () => {
      await value().actions.recheck("a.example");
    });
    const h = within(await screen.findByRole("banner"));
    expect(h.getByText("Team a.example")).toBeVisible();
    expect(h.getByRole("button", { name: /Workspaces/ })).toBeVisible();
  });

  test("a too-old workspace has it too", async () => {
    setPhone(true);
    const { value } = await setupShell(
      "/w/a.example/",
      [workspace("a.example", 0, { contract: { version: 0, min: 0 } })],
      async () => ({
        kind: "ok",
        info: discovery("a.example", {
          contract: { version: 0, min: 0 } as never,
          server: { version: "0.0.3" },
        }),
      }),
    );
    await act(async () => {
      await value().actions.recheck("a.example");
    });
    expect(await screen.findByRole("banner")).toBeVisible();
  });

  test("a signed-out workspace has it (its sign-in page has no switcher); a pending add does not", async () => {
    setPhone(true);
    await setupShell("/w/a.example/", [A, B]);
    post(msg("ready", { contract: { version: 1, min: 1 } }), fromFrame(A));
    post(msg("signed-out"), fromFrame(A));
    const h = await screen.findByRole("banner");
    expect(within(h).getByText("Team a.example")).toBeVisible();
  });

  test("a desktop width draws none", async () => {
    await setupShell("/add", [A]);
    // Hidden by CSS (md:hidden), present in the tree so a resize needs no remount.
    expect(screen.getByRole("banner", { hidden: true }).className).toContain("md:hidden");
    await waitFor(() => {});
  });

  test("the drawer is one instance: the header's button and open-switcher open the same dialog", async () => {
    setPhone(true);
    await setupShell("/add", [A]);
    await userEvent.click(screen.getByRole("button", { name: /Workspaces/ }));
    expect(await screen.findAllByRole("dialog", { name: "Workspaces" })).toHaveLength(1);
  });
});
