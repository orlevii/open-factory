import { act, cleanup, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { captureInstallPrompt } from "~/lib/install-prompt.ts";
import {
  fromFrame,
  msg,
  post,
  resetDb,
  setPhone,
  setupPushShell,
  workspace,
} from "~/test-shell.tsx";

const A = workspace("a.example", 0, { token: "tok-a" });
const B = workspace("b.example", 1, { token: "tok-b" });
const DAY = 86_400_000;
const IOS_SAFARI =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 17_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.2 Mobile/15E148 Safari/604.1";

let undo: (() => void) | null = null;
let stopCapture: (() => void) | null = null;
beforeEach(async () => {
  await resetDb();
  localStorage.clear();
});
afterEach(() => {
  undo?.();
  undo = null;
  stopCapture?.();
  stopCapture = null;
  vi.restoreAllMocks();
});

const ask = (name = "Team a.example") => `Get notified when agents need you in ${name}?`;
const signIn = (w = A) => {
  post(msg("ready", { contract: { version: 1, min: 1 } }), fromFrame(w));
  post(msg("signed-in", { token: w.token }), fromFrame(w));
};

/** A shell on workspace A in a push-capable browser whose permission is still undecided. */
async function shell(list = [A, B], url = "/w/a.example/") {
  const mounted = await setupPushShell(url, list);
  undo = mounted.undo;
  return mounted;
}

describe("the notify strip", () => {
  test("it appears once a workspace signs in and permission is undecided", async () => {
    await shell();
    expect(screen.queryByText(ask())).toBeNull();
    post(msg("ready", { contract: { version: 1, min: 1 } }), fromFrame(A));
    expect(screen.queryByText(ask())).toBeNull();
    post(msg("signed-in", { token: "tok-a" }), fromFrame(A));
    expect(await screen.findByText(ask())).toBeVisible();
    expect(screen.getByRole("button", { name: "Turn on" })).toBeVisible();
    expect(screen.getByRole("button", { name: "Not now" })).toBeVisible();
  });

  test("it is above the frame, not over it, and is gone when permission is decided", async () => {
    const { browser } = await shell();
    browser.state.permission = "granted";
    signIn();
    await act(async () => {});
    expect(screen.queryByText(ask())).toBeNull();
  });

  test("a browser that can't notify never sees it", async () => {
    await shell();
    undo?.();
    undo = null;
    signIn();
    await act(async () => {});
    expect(screen.queryByText(ask())).toBeNull();
  });

  test("Turn on subscribes with its first step, asks once, and ends the strip", async () => {
    const { browser, store, value } = await shell();
    signIn();
    await screen.findByText(ask());
    // The strip has prepared the workers by now (registered and keys read), so the tap's first step is subscribe.
    await waitFor(() => expect(browser.log).toContain("register a.example"));
    browser.log.length = 0;
    await userEvent.setup().click(screen.getByRole("button", { name: "Turn on" }));
    await waitFor(() => expect(browser.subs.size).toBe(2));
    expect(browser.log[0]).toBe("subscribe a.example");
    await waitFor(() => expect(screen.queryByText(ask())).toBeNull());
    expect((await store.app()).notifyDevice).toBe(true);
    await waitFor(() => expect(value().state.device).toBe("on"));
  });

  test("a refused prompt ends the strip, and the frame is told blocked", async () => {
    const { browser, value } = await shell();
    browser.state.onPrompt = "denied";
    signIn();
    await userEvent.setup().click(await screen.findByRole("button", { name: "Turn on" }));
    await waitFor(() => expect(screen.queryByText(ask())).toBeNull());
    await waitFor(() => expect(value().state.device).toBe("blocked"));
  });

  test("Not now hides it 14 days, and the second time for good", async () => {
    const { store } = await shell();
    signIn();
    await userEvent.setup().click(await screen.findByRole("button", { name: "Not now" }));
    expect(screen.queryByText(ask())).toBeNull();
    expect(await store.app()).toMatchObject({ stripDismissals: 1 });
    expect((await store.app()).stripDismissedAt).not.toBeNull();

    // Opened again within 14 days: still hidden.
    cleanup();
    undo?.();
    await shell();
    signIn();
    await act(async () => {});
    expect(screen.queryByText(ask())).toBeNull();

    // 15 days on: it comes back, once.
    cleanup();
    undo?.();
    const again = await shell();
    await again.store.setApp({ stripDismissedAt: new Date(Date.now() - 15 * DAY).toISOString() });
    cleanup();
    undo?.();
    await shell();
    signIn();
    await userEvent.setup().click(await screen.findByRole("button", { name: "Not now" }));
    expect((await store.app()).stripDismissals).toBe(2);

    // Never again, however long it has been.
    await store.setApp({ stripDismissedAt: new Date(Date.now() - 400 * DAY).toISOString() });
    cleanup();
    undo?.();
    await shell();
    signIn();
    await act(async () => {});
    expect(screen.queryByText(ask())).toBeNull();
  });

  test("it works on a phone too", async () => {
    setPhone(true);
    await shell();
    signIn();
    expect(await screen.findByText(ask())).toBeVisible();
  });
});

describe("the strip on iOS in the browser", () => {
  test("it asks to install; Install opens the Add to Home Screen drawer where the browser can't install", async () => {
    vi.spyOn(navigator, "userAgent", "get").mockReturnValue(IOS_SAFARI);
    await shell();
    signIn();
    expect(await screen.findByText("Install the app to get notifications.")).toBeVisible();
    expect(screen.queryByRole("button", { name: "Turn on" })).toBeNull();
    await userEvent.setup().click(screen.getByRole("button", { name: "Install" }));
    const drawer = within(await screen.findByRole("dialog", { name: "Add to Home Screen" }));
    expect(drawer.getAllByRole("listitem")).toHaveLength(3);
    expect(screen.queryByRole("dialog", { name: "Notifications" })).toBeNull();
  });

  test("Install uses the browser's install prompt when it offered one", async () => {
    vi.spyOn(navigator, "userAgent", "get").mockReturnValue(IOS_SAFARI);
    await shell();
    stopCapture = captureInstallPrompt();
    const prompt = vi.fn(async () => ({ outcome: "accepted" }));
    act(() => {
      window.dispatchEvent(
        Object.assign(new Event("beforeinstallprompt", { cancelable: true }), { prompt }),
      );
    });
    signIn();
    await userEvent.setup().click(await screen.findByRole("button", { name: "Install" }));
    expect(prompt).toHaveBeenCalledOnce();
    expect(screen.queryByRole("dialog", { name: "Add to Home Screen" })).toBeNull();
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});
