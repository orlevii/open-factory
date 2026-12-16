import { SHELL_CONTRACT_VERSION } from "@brownie/shared";
import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { captureInstallPrompt } from "~/lib/install-prompt.ts";
import { THEME_KEY } from "~/lib/theme.ts";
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
import { APP_VERSION } from "~/version.ts";

const A = workspace("a.example", 0);
const B = workspace("b.example", 1);

let stopCapture: (() => void) | null = null;
beforeEach(async () => {
  await resetDb();
  localStorage.clear();
  document.documentElement.dataset.theme = "light";
});
afterEach(() => {
  stopCapture?.();
  stopCapture = null;
  localStorage.clear();
  delete document.documentElement.dataset.theme;
  vi.restoreAllMocks();
});

const ready = (w: typeof A) =>
  post(msg("ready", { contract: { version: 1, min: 1 } }), fromFrame(w));

async function openAppMenu() {
  await userEvent.setup().click(screen.getByRole("button", { name: "App settings" }));
  return screen.findByRole("menu");
}

/** A `beforeinstallprompt` as Chromium fires it, captured the way main.tsx captures it. */
function offerInstall() {
  stopCapture = captureInstallPrompt();
  const prompt = vi.fn(async () => ({ outcome: "accepted" }));
  act(() => {
    window.dispatchEvent(
      Object.assign(new Event("beforeinstallprompt", { cancelable: true }), { prompt }),
    );
  });
  return prompt;
}

describe("the app menu on the rail", () => {
  test("Theme as a radio group, About with the versions, and no Notifications item yet", async () => {
    await setupShell("/w/a.example/", [A]);
    const menu = within(await openAppMenu());
    expect(menu.getByText("Theme")).toBeInTheDocument();
    expect(menu.getAllByRole("menuitemradio").map((r) => r.textContent)).toEqual([
      "System",
      "Light",
      "Dark",
    ]);
    expect(menu.getByRole("menuitemradio", { name: "System" })).toHaveAttribute(
      "aria-checked",
      "true",
    );
    expect(menu.queryByText(/Notifications/)).toBeNull();
    // No prompt was offered: no Install app.
    expect(menu.queryByRole("menuitem", { name: /Install app/ })).toBeNull();
    const about = menu.getByRole("menuitem", { name: /About/ });
    expect(about).toHaveTextContent(`Brownie app ${APP_VERSION} · contract 1`);
    expect(SHELL_CONTRACT_VERSION).toBe(1);
    expect(about).toHaveAttribute("href", "https://usebrownie.co/docs");
    expect(about).toHaveAttribute("target", "_blank");
    expect(about.getAttribute("rel")).toContain("noopener");
  });

  test("choosing Dark sets the theme on the document and every frame", async () => {
    await setupShell("/w/a.example/", [A, B]);
    ready(A);
    // B is live too (opened, then left): both frames have booted.
    await act(async () => {});
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: /Team b\.example/ }));
    ready(B);
    const posts = [A, B].map((w) => vi.spyOn(frameOf(w).contentWindow as Window, "postMessage"));
    await user.click(within(await openAppMenu()).getByRole("menuitemradio", { name: "Dark" }));
    expect(document.documentElement.dataset.theme).toBe("dark");
    expect(localStorage.getItem(THEME_KEY)).toBe("dark");
    for (const spy of posts)
      await waitFor(() =>
        expect(spy).toHaveBeenCalledWith(
          expect.objectContaining({ type: "shell-state", theme: "dark" }),
          expect.any(String),
        ),
      );
    expect(
      within(await openAppMenu()).getByRole("menuitemradio", { name: "Dark" }),
    ).toHaveAttribute("aria-checked", "true");
  });

  test("Install app is there only when the browser offered it, and shows its prompt", async () => {
    await setupShell("/w/a.example/", [A]);
    const prompt = offerInstall();
    const user = userEvent.setup();
    await user.click(within(await openAppMenu()).getByRole("menuitem", { name: "Install app" }));
    expect(prompt).toHaveBeenCalledOnce();
    expect(within(await openAppMenu()).queryByRole("menuitem", { name: "Install app" })).toBeNull();
  });
});

describe("the app menu in the phone switcher's footer", () => {
  async function openDrawer() {
    setPhone(true);
    await setupShell("/w/a.example/", [A, B]);
    ready(A);
    post(msg("open-switcher"), fromFrame(A));
    return within(await screen.findByRole("dialog", { name: "Workspaces" }));
  }

  test("Add a server, then Theme as three radios in a 48px row, then About", async () => {
    const d = await openDrawer();
    const group = d.getByRole("radiogroup", { name: "Theme" });
    expect(
      within(group)
        .getAllByRole("radio")
        .map((r) => r.getAttribute("aria-label") ?? r.closest("label")?.textContent),
    ).toEqual(["System", "Light", "Dark"]);
    expect(within(group).getByRole("radio", { name: "System" })).toBeChecked();
    expect(group.className).toContain("min-h-12");
    expect(d.queryByText(/Notifications/)).toBeNull();
    expect(d.queryByRole("button", { name: "Install app" })).toBeNull();
    const about = d.getByRole("link", { name: /About/ });
    expect(about).toHaveTextContent(`Brownie app ${APP_VERSION} · contract 1`);
    // Add a server comes first.
    const add = d.getByRole("link", { name: "Add a server" });
    expect(add.compareDocumentPosition(group) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  test("choosing Light there applies it", async () => {
    document.documentElement.dataset.theme = "dark";
    const d = await openDrawer();
    await userEvent.setup().click(d.getByRole("radio", { name: "Light" }));
    expect(document.documentElement.dataset.theme).toBe("light");
    expect(localStorage.getItem(THEME_KEY)).toBe("light");
    expect(d.getByRole("radio", { name: "Light" })).toBeChecked();
  });

  test("Install app is a row when the browser offered it", async () => {
    const d = await openDrawer();
    const prompt = offerInstall();
    await userEvent.setup().click(await d.findByRole("button", { name: "Install app" }));
    expect(prompt).toHaveBeenCalledOnce();
  });
});
