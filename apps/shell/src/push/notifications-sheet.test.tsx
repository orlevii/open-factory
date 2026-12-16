import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { NOTIFICATIONS } from "~/copy.ts";
import {
  fromFrame,
  msg,
  post,
  resetDb,
  setPhone,
  setupPushShell,
  workspace,
} from "~/test-shell.tsx";

const A = workspace("a.example", 0, { token: "tok-a", name: "Team A" });
const B = workspace("b.example", 1, { token: "tok-b", name: "Team B" });
const IOS_SAFARI =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 17_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.2 Mobile/15E148 Safari/604.1";

let undo: (() => void) | null = null;
beforeEach(async () => {
  await resetDb();
  localStorage.clear();
});
afterEach(() => {
  undo?.();
  undo = null;
  vi.restoreAllMocks();
});

async function shell(list = [A, B], url = "/w/a.example/") {
  const mounted = await setupPushShell(url, list);
  undo = mounted.undo;
  return mounted;
}

async function openSheet() {
  const user = userEvent.setup();
  await user.click(screen.getByRole("button", { name: "App settings" }));
  await user.click(await screen.findByRole("menuitem", { name: /^Notifications/ }));
  return { user, sheet: within(await screen.findByRole("dialog", { name: "Notifications" })) };
}

describe("the Notifications sheet", () => {
  test("it has the design's sections and copy, and every switch has a name", async () => {
    await shell();
    const { sheet } = await openSheet();
    for (const text of [
      "This device",
      "Notify on this device",
      "Workspaces",
      "Muted workspaces don't send notifications or add to the badge.",
      "What you get",
      "Who needs you and how many, never what they wrote. Nothing for what you have open in front of you.",
    ])
      expect(sheet.getByText(text)).toBeVisible();
    expect(sheet.getByText(/^Get a notification when an agent writes to you/)).toBeVisible();
    const switches = sheet.getAllByRole("switch");
    expect(switches.map((s) => s.getAttribute("aria-label") ?? "device")).toEqual([
      "device",
      "Notify, Team A",
      "Notify, Team B",
    ]);
    expect(sheet.getByRole("switch", { name: "Notify on this device" })).not.toBeChecked();
    // Off until the device is on: the rows can't be switched, and there is nothing to test.
    const rowA = sheet.getByRole("switch", { name: "Notify, Team A" });
    expect(rowA).toHaveAttribute("aria-disabled", "true");
    expect(rowA).not.toBeDisabled();
    expect(rowA.className).not.toMatch(/opacity/);
    // Described by the device help line, which says why.
    const helpId = rowA.getAttribute("aria-describedby");
    expect(helpId).toBeTruthy();
    expect(document.getElementById(helpId ?? "")).toHaveTextContent(/^Get a notification when/);
    expect(sheet.queryByRole("button", { name: /Send a test/ })).toBeNull();
  });

  test("a disabled row switch stays focusable and a click does nothing", async () => {
    await shell();
    const { user, sheet } = await openSheet();
    const rowA = sheet.getByRole("switch", { name: "Notify, Team A" });
    rowA.focus();
    expect(rowA).toHaveFocus();
    await user.click(rowA);
    expect(rowA).not.toBeChecked();
    expect(rowA).toHaveAttribute("aria-disabled", "true");
  });

  test("one column of switches: the device switch and every row's end their line, Send a test before them", async () => {
    const { browser } = await shell();
    browser.state.permission = "granted";
    const { user, sheet } = await openSheet();
    await user.click(sheet.getByRole("switch", { name: "Notify on this device" }));
    const test = await sheet.findAllByRole("button", { name: /^Send a test/ });
    const rowA = sheet.getByRole("switch", { name: "Notify, Team A" });
    const li = rowA.closest("li") as HTMLElement;
    // The slot before the switch is reserved on every row, so the switches never move.
    const slotOf = (el: Element) => el.parentElement as HTMLElement;
    expect(slotOf(test[0] as HTMLElement).nextElementSibling).toBe(rowA);
    expect(li.querySelector("svg.lucide-send")).not.toBeNull();
    const rows = sheet.getAllByRole("listitem");
    for (const row of rows) {
      const sw = within(row).getByRole("switch");
      expect(sw.previousElementSibling).toHaveClass("w-28");
    }
  });

  test("the sheet is 420px wide", async () => {
    await shell();
    await openSheet();
    expect(document.querySelector("[data-slot=sheet-content]")?.className).toContain("26.25rem");
  });

  test("the device switch subscribes every workspace with one prompt, and off removes them all", async () => {
    const { browser, store } = await shell();
    const { user, sheet } = await openSheet();
    await user.click(sheet.getByRole("switch", { name: "Notify on this device" }));
    await waitFor(() => expect(browser.subs.size).toBe(2));
    expect(browser.log.filter((l) => l.startsWith("subscribe"))).toEqual([
      "subscribe a.example",
      "subscribe b.example",
    ]);
    await waitFor(() =>
      expect(sheet.getByRole("switch", { name: "Notify on this device" })).toBeChecked(),
    );
    await waitFor(() => expect(sheet.getByText("On for this device.")).toBeVisible());
    expect(sheet.getByRole("switch", { name: "Notify, Team A" })).toBeChecked();

    await user.click(sheet.getByRole("switch", { name: "Notify on this device" }));
    await waitFor(() => expect(browser.subs.size).toBe(0));
    expect((await store.app()).notifyDevice).toBe(false);
    // Mutes are untouched by the device switch.
    expect((await store.get("a.example"))?.muted).toBe(false);
  });

  test("a Notify switch off mutes that workspace: its subscription is removed, the other stays", async () => {
    const { browser, store, servers } = await shell();
    const { user, sheet } = await openSheet();
    await user.click(sheet.getByRole("switch", { name: "Notify on this device" }));
    await waitFor(() =>
      expect(sheet.getByRole("switch", { name: "Notify, Team B" })).not.toHaveAttribute(
        "aria-disabled",
      ),
    );

    await user.click(sheet.getByRole("switch", { name: "Notify, Team B" }));
    await waitFor(() => expect(browser.subs.has("b.example")).toBe(false));
    expect(browser.subs.has("a.example")).toBe(true);
    expect(await store.get("b.example")).toMatchObject({ muted: true, pushSubscriptionId: null });
    expect(
      servers.calls.some(
        (c) =>
          c.method === "DELETE" &&
          c.url === "https://b.example/api/push/subscriptions/sub-b.example",
      ),
    ).toBe(true);
    expect(sheet.getByRole("switch", { name: "Notify, Team B" })).not.toBeChecked();

    await user.click(sheet.getByRole("switch", { name: "Notify, Team B" }));
    await waitFor(() => expect(browser.subs.has("b.example")).toBe(true));
  });

  test("a row's switch waits while its mute is in flight", async () => {
    const { servers } = await shell();
    const { user, sheet } = await openSheet();
    await user.click(sheet.getByRole("switch", { name: "Notify on this device" }));
    const rowB = () => sheet.getByRole("switch", { name: "Notify, Team B" });
    await waitFor(() => expect(rowB()).not.toHaveAttribute("aria-disabled"));
    // B's server holds the DELETE until the test lets it go.
    const fetchMock = servers.fetch as unknown as ReturnType<typeof vi.fn>;
    const serve = fetchMock.getMockImplementation() as typeof fetch;
    let release = () => {};
    fetchMock.mockImplementation((input: RequestInfo | URL, init?: RequestInit) =>
      init?.method === "DELETE"
        ? new Promise<Response>((resolve) => {
            release = () => void serve(input, init).then(resolve);
          })
        : serve(input, init),
    );
    await user.click(rowB());
    await waitFor(() => expect(rowB()).toHaveAttribute("aria-disabled", "true"));
    expect(rowB()).toHaveAttribute("aria-busy", "true");
    act(() => release());
    await waitFor(() => expect(rowB()).not.toHaveAttribute("aria-disabled"));
    expect(rowB()).not.toBeChecked();
  });

  test("Send a test is on the rows that are on, calls the server with the bearer and says so", async () => {
    const { servers } = await shell();
    const { user, sheet } = await openSheet();
    await user.click(sheet.getByRole("switch", { name: "Notify on this device" }));
    await waitFor(() =>
      expect(sheet.getByRole("switch", { name: "Notify, Team B" })).not.toHaveAttribute(
        "aria-disabled",
      ),
    );
    await user.click(sheet.getByRole("switch", { name: "Notify, Team B" }));
    await waitFor(() =>
      expect(sheet.getAllByRole("button", { name: /^Send a test/ })).toHaveLength(1),
    );

    await user.click(sheet.getByRole("button", { name: "Send a test, Team A" }));
    const call = servers.calls.find((c) => c.url === "https://a.example/api/push/test");
    expect(call?.headers.authorization).toBe("Bearer tok-a");
    expect(await sheet.findByText(/^Sent\. Nothing arrived\?/)).toBeVisible();
    // Never an endpoint in the sheet.
    expect(document.body.textContent).not.toContain("push.example");
  });

  test("the host line shows only for a name that repeats", async () => {
    const same = workspace("c.example", 2, { token: "tok-c", name: "Team A" });
    await shell([A, B, same]);
    const { sheet } = await openSheet();
    expect(sheet.getByText("a.example")).toBeVisible();
    expect(sheet.getByText("c.example")).toBeVisible();
    expect(sheet.queryByText("b.example")).toBeNull();
  });

  test("blocked: the switch is locked and the help names where to allow it", async () => {
    const { browser } = await shell();
    browser.state.permission = "denied";
    window.dispatchEvent(new Event("focus"));
    const { sheet } = await openSheet();
    await waitFor(() => expect(sheet.getByText(/^Blocked in your browser/)).toBeVisible());
    expect(sheet.getByRole("switch", { name: "Notify on this device" })).toBeDisabled();
    expect(sheet.getByText("Use the icon at the left of the address bar.")).toBeVisible();
    expect(sheet.queryByText(/Settings ›/)).toBeNull();
  });

  test("blocked on Android names only Android's place", async () => {
    vi.spyOn(navigator, "userAgent", "get").mockReturnValue(
      "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Mobile Safari/537.36",
    );
    const { browser } = await shell();
    browser.state.permission = "denied";
    window.dispatchEvent(new Event("focus"));
    const { sheet } = await openSheet();
    await waitFor(() => expect(sheet.getByText("Site settings › Notifications.")).toBeVisible());
    expect(sheet.queryByText("Use the icon at the left of the address bar.")).toBeNull();
  });

  test("the blocked help is the CPO's two lines", () => {
    expect(NOTIFICATIONS.help.blocked).toBe(
      "Blocked in your browser. Allow notifications for Brownie, then come back: this updates by itself.",
    );
    expect(NOTIFICATIONS.help.blockedWhere).toEqual({
      ios: "Settings › Notifications › Brownie.",
      android: "Site settings › Notifications.",
      desktop: "Use the icon at the left of the address bar.",
    });
  });

  test("iOS in the browser: install first, locked", async () => {
    vi.spyOn(navigator, "userAgent", "get").mockReturnValue(IOS_SAFARI);
    await shell();
    const { sheet } = await openSheet();
    expect(
      sheet.getByText("iPhone only allows notifications for apps on the Home Screen."),
    ).toBeVisible();
    expect(sheet.getByRole("switch", { name: "Notify on this device" })).toBeDisabled();
  });

  test("iOS in the browser: Show me how closes the sheet and opens the Add to Home Screen drawer; Done closes it", async () => {
    vi.spyOn(navigator, "userAgent", "get").mockReturnValue(IOS_SAFARI);
    const { value } = await shell();
    const { user, sheet } = await openSheet();
    await user.click(sheet.getByRole("button", { name: "Show me how" }));
    const drawer = within(await screen.findByRole("dialog", { name: "Add to Home Screen" }));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Notifications" })).toBeNull());
    expect(value().state.notificationsOpen).toBe(false);
    const items = drawer.getAllByRole("listitem");
    expect(items).toHaveLength(3);
    expect(items[0]).toHaveTextContent("Tap Share");
    expect(items[0]).toHaveTextContent(
      "In Safari, the square with an arrow, at the bottom of the screen.",
    );
    expect(items[1]).toHaveTextContent("Choose Add to Home Screen");
    expect(items[1]).toHaveTextContent("Scroll down in the list if you don't see it.");
    expect(items[2]).toHaveTextContent("Open Brownie from your Home Screen");
    expect(items[2]).toHaveTextContent(
      "It starts empty: add your servers again, then turn on Notifications.",
    );
    expect(document.querySelector("img")).toBeNull();
    await user.click(drawer.getByRole("button", { name: "Done" }));
    await waitFor(() => expect(value().state.addToHomeOpen).toBe(false));
  });

  test("Show me how is only on the install-first state", async () => {
    await shell();
    const { sheet } = await openSheet();
    expect(sheet.queryByRole("button", { name: "Show me how" })).toBeNull();
  });

  test("a browser that can't notify has no switch, only the reason", async () => {
    await shell();
    undo?.();
    undo = null;
    window.dispatchEvent(new Event("focus"));
    const { sheet } = await openSheet();
    await waitFor(() =>
      expect(sheet.queryByRole("switch", { name: "Notify on this device" })).toBeNull(),
    );
    expect(sheet.getByText("This browser can't send notifications.")).toBeVisible();
  });

  test("a workspace whose subscription failed says so on its row", async () => {
    const { browser } = await shell();
    const { user, sheet } = await openSheet();
    // The permission is granted but the browser's push service refuses the subscription.
    browser.state.permission = "granted";
    for (const reg of await Promise.all(
      ["a.example", "b.example"].map((h) => browser.container.getRegistration(`/w/${h}/`)),
    ))
      if (reg)
        vi.mocked(reg.pushManager.subscribe).mockRejectedValue(new Error("push service down"));
    await user.click(sheet.getByRole("switch", { name: "Notify on this device" }));
    // The permission is granted, so the device is on; each workspace that didn't subscribe says so on its row.
    await waitFor(() =>
      expect(sheet.getAllByText("Couldn't turn on notifications. Try again.")).toHaveLength(3),
    );
    expect(sheet.queryByRole("button", { name: /^Send a test/ })).toBeNull();
  });

  test("a whole-device failure says so inline under the device switch, never as a toast", async () => {
    const { browser } = await shell();
    const { user, sheet } = await openSheet();
    browser.state.permission = "granted";
    for (const reg of await Promise.all(
      ["a.example", "b.example"].map((h) => browser.container.getRegistration(`/w/${h}/`)),
    ))
      if (reg)
        vi.mocked(reg.pushManager.subscribe).mockRejectedValue(new Error("push service down"));
    await user.click(sheet.getByRole("switch", { name: "Notify on this device" }));
    const sw = sheet.getByRole("switch", { name: "Notify on this device" });
    await waitFor(() =>
      expect(document.getElementById(sw.getAttribute("aria-describedby") ?? "")).toHaveTextContent(
        "Couldn't turn on notifications. Try again.",
      ),
    );
    // Under the switch and on each row; no toast and no status region anywhere.
    await waitFor(() =>
      expect(sheet.getAllByText("Couldn't turn on notifications. Try again.")).toHaveLength(3),
    );
    expect(document.querySelector("[data-sonner-toast], [data-sonner-toaster] li")).toBeNull();
  });

  test("on a phone it is a bottom drawer opened from the switcher's footer, which it replaces", async () => {
    setPhone(true);
    const { value } = await shell();
    const user = userEvent.setup();
    post(msg("ready", { contract: { version: 1, min: 1 } }), fromFrame(A));
    post(msg("open-switcher"), fromFrame(A));
    const drawer = within(await screen.findByRole("dialog", { name: "Workspaces" }));
    await user.click(drawer.getByRole("button", { name: /^Notifications/ }));
    const sheet = within(await screen.findByRole("dialog", { name: "Notifications" }));
    expect(sheet.getByRole("switch", { name: "Notify on this device" })).toBeVisible();
    expect(sheet.getByRole("button", { name: "Close" })).toBeVisible();
    expect(value().state.switcherOpen).toBe(false);
    await user.click(sheet.getByRole("button", { name: "Close" }));
    await waitFor(() => expect(value().state.notificationsOpen).toBe(false));
  });
});

describe("the frames and the sheet", () => {
  const ready = (w: typeof A) =>
    post(msg("ready", { contract: { version: 1, min: 1 } }), fromFrame(w));
  const spyPosts = (w: typeof A) => {
    const spy = vi.spyOn(fromFrame(w).source as Window, "postMessage");
    return () =>
      spy.mock.calls
        .map((c) => c[0] as { type: string; notifications?: string })
        .filter((m) => m.type === "shell-state")
        .at(-1);
  };

  test("open-notifications from the frame on screen opens the sheet", async () => {
    await shell();
    ready(A);
    post(msg("open-notifications"), fromFrame(A));
    expect(await screen.findByRole("dialog", { name: "Notifications" })).toBeVisible();
  });

  test("a frame that isn't on screen can't open it", async () => {
    const { history } = await shell();
    ready(A);
    act(() => history.push("/w/b.example/"));
    await screen.findByTitle("Team B");
    post(msg("open-notifications"), fromFrame(A));
    await act(async () => {});
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  test("the frame is told the device state: blocked when denied", async () => {
    const { browser } = await shell();
    browser.state.permission = "denied";
    ready(A);
    const last = spyPosts(A);
    window.dispatchEvent(new Event("focus"));
    await waitFor(() => expect(last()?.notifications).toBe("blocked"));
  });

  test("the frame is told on once the device is turned on, and off again after", async () => {
    const { browser } = await shell();
    ready(A);
    const last = spyPosts(A);
    const { user, sheet } = await openSheet();
    expect(browser.state.permission).toBe("default");
    await user.click(sheet.getByRole("switch", { name: "Notify on this device" }));
    await waitFor(() => expect(last()?.notifications).toBe("on"));
    await user.click(sheet.getByRole("switch", { name: "Notify on this device" }));
    await waitFor(() => expect(last()?.notifications).toBe("off"));
  });
});
