import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, render, renderHook, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { notify } from "@/components/ui/toaster";
import { type Handler, json, mockApi } from "@/test/mock-api";
import { closeAddToHome, useAddToHomeOpen } from "../install/install-state";
import NotificationsSheet from "./notifications-sheet";
import { bindPushDevices, resetPush, syncPush } from "./push-state";

vi.mock("@/components/ui/toaster", async (orig) => ({
  ...(await orig<typeof import("@/components/ui/toaster")>()),
  notify: vi.fn(),
}));

const ANDROID =
  "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Mobile Safari/537.36";
const IPHONE =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Mobile/15E148 Safari/604.1";
const DESKTOP =
  "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36";

const KEY = Uint8Array.from([4, 1, 2, 3, 250, 251, 252, 253]);
const b64url = (b: Uint8Array) =>
  btoa(String.fromCharCode(...b))
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replace(/=+$/, "");

type Opts = {
  ua?: string;
  standalone?: boolean;
  secure?: boolean;
  hasPush?: boolean;
  permission?: NotificationPermission;
  request?: () => Promise<NotificationPermission>;
  existing?: string | null;
  subscribeFails?: boolean;
};

/** Fakes only the browser's edges: Notification, the service worker's PushManager, window flags. */
function browser(o: Opts = {}) {
  let current: {
    endpoint: string;
    options: { applicationServerKey: ArrayBuffer };
    toJSON(): unknown;
    unsubscribe(): Promise<boolean>;
  } | null = null;
  const makeSub = (endpoint: string, key: Uint8Array) => {
    const sub = {
      endpoint,
      options: { applicationServerKey: key.slice().buffer },
      toJSON: () => ({ endpoint, keys: { p256dh: "p", auth: "a" } }),
      unsubscribe: async () => {
        if (current === sub) current = null;
        return true;
      },
    };
    return sub;
  };
  if (o.existing) current = makeSub(o.existing, KEY);
  const pushManager = {
    getSubscription: async () => current,
    subscribe: async (opts: { applicationServerKey: Uint8Array }) => {
      if (o.subscribeFails) throw new Error("push service unreachable");
      current = makeSub("https://push.example/new", new Uint8Array(opts.applicationServerKey));
      return current;
    },
  };
  const FakeNotification = {
    permission: (o.permission ?? "default") as NotificationPermission,
    requestPermission: async () => {
      const result = (await o.request?.()) ?? "granted";
      FakeNotification.permission = result;
      return result;
    },
  };
  vi.stubGlobal("Notification", FakeNotification);
  vi.stubGlobal("isSecureContext", o.secure ?? true);
  if (o.hasPush ?? true) vi.stubGlobal("PushManager", class {});
  else delete (globalThis as { PushManager?: unknown }).PushManager;
  vi.stubGlobal("navigator", {
    userAgent: o.ua ?? ANDROID,
    maxTouchPoints: 0,
    standalone: o.standalone,
    serviceWorker: { ready: Promise.resolve({ pushManager }) },
  });
}

type Device = { id: string; endpoint: string; deviceName: string; lastNotifiedAt: string | null };
const device = (id: string, endpoint: string, deviceName: string, at: string | null = null) => ({
  id,
  endpoint,
  deviceName,
  lastNotifiedAt: at,
});
const THIS = device("dev-this", "https://push.example/this", "Android phone · Chrome");

function server(devices: Device[] = [], over: Record<string, Handler> = {}) {
  return mockApi({
    "GET /api/push/key": () => json({ publicKey: b64url(KEY) }),
    "GET /api/push/subscriptions": () => json({ devices }),
    "POST /api/push/subscriptions": (body) => {
      const b = body as { endpoint: string; deviceName: string };
      return json(
        { id: "dev-new", endpoint: b.endpoint, deviceName: b.deviceName, lastNotifiedAt: null },
        201,
      );
    },
    "DELETE /api/push/subscriptions/dev-b": () => json(null, 204),
    "POST /api/push/test": () => json(null, 204),
    ...over,
  });
}

let unbind = () => {};
function open(close: () => void = () => {}) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  unbind = bindPushDevices(qc);
  return render(
    <QueryClientProvider client={qc}>
      <NotificationsSheet spec={{ kind: "notifications" }} sheetId={1} close={close} />
    </QueryClientProvider>,
  );
}

const theSwitch = () => screen.getByRole("switch", { name: "Notify me on this device" });
const settle = () => act(() => syncPush());

beforeEach(async () => {
  localStorage.clear();
  vi.mocked(notify).mockClear();
  browser();
  await resetPush();
});
afterEach(() => {
  unbind();
  closeAddToHome();
  vi.unstubAllGlobals();
});

const OFF_HELP =
  "Get a notification when an agent writes to you or something needs you, even when Open Factory is closed.";

describe("the switch in each state", () => {
  type Row = {
    name: string;
    setup(): Promise<void> | void;
    help: string | RegExp;
    switch: "off" | "on" | "disabled-off" | "absent";
  };
  const rows: Row[] = [
    {
      name: "off",
      setup: () => {
        browser();
        server();
      },
      help: OFF_HELP,
      switch: "off",
    },
    {
      name: "on",
      setup: () => {
        browser({ existing: THIS.endpoint });
        server([THIS]);
      },
      help: "On for this device.",
      switch: "on",
    },
    {
      name: "blocked (desktop)",
      setup: () => {
        browser({ permission: "denied", ua: DESKTOP });
        server();
      },
      help: /Blocked in your browser\. Allow notifications for Open Factory, then come back: this updates by itself\./,
      switch: "disabled-off",
    },
    {
      name: "install first",
      setup: () => {
        browser({ ua: IPHONE });
        server();
      },
      help: "iPhone only allows notifications for apps on the Home Screen.",
      switch: "disabled-off",
    },
    {
      name: "unsupported: insecure",
      setup: () => {
        browser({ secure: false });
        server();
      },
      help: "Notifications need a secure (https) connection.",
      switch: "absent",
    },
    {
      name: "unsupported: old iOS",
      setup: () => {
        browser({ ua: IPHONE.replace("17_4", "16_3").replace("17.4", "16.3") });
        server();
      },
      help: "Update to iOS 16.4 or later to get notifications.",
      switch: "absent",
    },
    {
      name: "unsupported: no push",
      setup: () => {
        browser({ hasPush: false });
        server();
      },
      help: "This browser can't send notifications.",
      switch: "absent",
    },
    {
      name: "stopped",
      setup: () => {
        localStorage.setItem("bwn-push", "1");
        browser({ permission: "granted", subscribeFails: true });
        server();
      },
      help: "Notifications on this device stopped working. Turn them on again.",
      switch: "off",
    },
  ];

  test.each(rows)("$name", async (row) => {
    await row.setup();
    open();
    await settle();
    expect(await screen.findByText(row.help)).toBeInTheDocument();
    if (row.switch === "absent") {
      expect(screen.queryByRole("switch")).not.toBeInTheDocument();
      return;
    }
    expect(theSwitch()).toHaveAttribute("aria-checked", row.switch === "on" ? "true" : "false");
    if (row.switch === "disabled-off") expect(theSwitch()).toBeDisabled();
    else expect(theSwitch()).toBeEnabled();
  });

  test.each([
    ["iPhone", IPHONE, "On iPhone: Settings › Notifications › Open Factory."],
    ["Android", ANDROID, "In Chrome: Site settings › Notifications."],
    ["desktop", DESKTOP, "Use the icon at the left of the address bar."],
  ])("blocked names the %s place to allow it, as the design gives it", async (_n, ua, line) => {
    browser({ permission: "denied", ua, standalone: ua === IPHONE });
    server();
    open();
    await settle();
    expect(await screen.findByText(line)).toBeInTheDocument();
  });
});

describe("before the first sync settles", () => {
  test("the switch waits instead of flashing Off, then shows On", async () => {
    browser({ existing: THIS.endpoint });
    server([THIS]);
    open();
    expect(theSwitch()).toBeDisabled();
    expect(screen.queryByText(OFF_HELP)).not.toBeInTheDocument();
    await settle();
    expect(await screen.findByText("On for this device.")).toBeInTheDocument();
    expect(theSwitch()).toBeEnabled();
    expect(theSwitch()).toBeChecked();
  });
});

describe("turning on", () => {
  test("turning the switch on shows Turning on… and Waiting for your browser until the browser answers", async () => {
    let answer: (p: NotificationPermission) => void = () => {};
    browser({ request: () => new Promise((r) => (answer = r)) });
    server();
    open();
    await settle();
    await userEvent.click(theSwitch());
    expect(await screen.findByText("Turning on…")).toBeInTheDocument();
    expect(screen.getByText("Waiting for your browser")).toBeInTheDocument();
    await act(async () => answer("granted"));
    expect(await screen.findByText("On for this device.")).toBeInTheDocument();
    expect(screen.queryByText("Waiting for your browser")).not.toBeInTheDocument();
  });

  test("Couldn't turn on is announced as text, not colour alone", async () => {
    browser({ subscribeFails: true });
    server();
    open();
    await settle();
    await userEvent.click(theSwitch());
    const text = "Couldn't turn on notifications. Try again.";
    expect(await screen.findByText(text)).toBeInTheDocument();
    expect(theSwitch()).toHaveAccessibleDescription(text);
  });

  test("turning the switch off goes back to Off", async () => {
    browser({ existing: THIS.endpoint });
    server([THIS]);
    open();
    await settle();
    await userEvent.click(await screen.findByRole("switch", { name: /Notify me/ }));
    expect(await screen.findByText(OFF_HELP)).toBeInTheDocument();
  });
});

describe("Send a test", () => {
  test("is only there while on", async () => {
    server();
    open();
    await settle();
    expect(screen.queryByRole("button", { name: "Send a test" })).not.toBeInTheDocument();
  });

  test("Send a test says Sent. Nothing arrived? Check your device's notification settings.", async () => {
    browser({ existing: THIS.endpoint });
    const api = server([THIS]);
    open();
    await settle();
    await userEvent.click(await screen.findByRole("button", { name: "Send a test" }));
    expect(await screen.findByRole("status")).toHaveTextContent(
      "Sent. Nothing arrived? Check your device's notification settings.",
    );
    expect(api.calls.some((c) => c.method === "POST" && c.url.endsWith("/api/push/test"))).toBe(
      true,
    );
  });

  test("a device the server no longer knows goes to stopped, off, with no separate message", async () => {
    browser({ existing: THIS.endpoint });
    server([THIS], { "POST /api/push/test": () => json({ error: "gone" }, 410) });
    open();
    await settle();
    await userEvent.click(await screen.findByRole("button", { name: "Send a test" }));
    expect(
      await screen.findByText("Notifications on this device stopped working. Turn them on again."),
    ).toBeInTheDocument();
    expect(theSwitch()).not.toBeChecked();
    expect(screen.queryByRole("button", { name: "Send a test" })).not.toBeInTheDocument();
    expect(screen.queryByText(/isn't registered any more/)).not.toBeInTheDocument();
  });

  test("while sending it says Sending… and ignores a second press", async () => {
    browser({ existing: THIS.endpoint });
    let release: () => void = () => {};
    let posts = 0;
    server([THIS], {
      "POST /api/push/test": async () => {
        posts++;
        await new Promise<void>((r) => (release = r));
        return json(null, 204);
      },
    });
    open();
    await settle();
    await userEvent.click(await screen.findByRole("button", { name: "Send a test" }));
    const pending = await screen.findByRole("button", { name: /Sending…/ });
    await userEvent.click(pending);
    expect(posts).toBe(1);
    await act(async () => release());
    expect(await screen.findByRole("button", { name: "Send a test" })).toBeInTheDocument();
  });

  test("a failure says so", async () => {
    browser({ existing: THIS.endpoint });
    server([THIS], { "POST /api/push/test": () => json({ error: "boom" }, 500) });
    open();
    await settle();
    await userEvent.click(await screen.findByRole("button", { name: "Send a test" }));
    expect(await screen.findByRole("status")).toHaveTextContent(
      "Couldn't send the test. Try again.",
    );
    expect(theSwitch()).toBeChecked();
  });
});

test("Show me how closes the Notifications sheet first, then opens the Add to Home Screen steps", async () => {
  browser({ ua: IPHONE });
  server();
  const homeSheetOpen = renderHook(() => useAddToHomeOpen());
  const order: string[] = [];
  const close = vi.fn(() => order.push(`close(home open: ${homeSheetOpen.result.current})`));
  open(close);
  await settle();
  await userEvent.click(await screen.findByRole("button", { name: "Show me how" }));
  expect(close).toHaveBeenCalledTimes(1);
  expect(order).toEqual(["close(home open: false)"]);
  expect(homeSheetOpen.result.current).toBe(true);
});

test("the Show me how button is not part of the switch's description", async () => {
  browser({ ua: IPHONE });
  server();
  open();
  await settle();
  expect(theSwitch()).toHaveAccessibleDescription(
    "iPhone only allows notifications for apps on the Home Screen.",
  );
});

describe("other devices", () => {
  const others = [
    device("dev-a", "https://push.example/a", "Pixel 8 · Chrome", new Date().toISOString()),
    device("dev-b", "https://push.example/b", "Pixel 8 · Chrome"),
  ];

  test("other devices list by derived label with last notified, and Remove takes the row away with a toast", async () => {
    browser({ existing: THIS.endpoint });
    const api = server([THIS, ...others]);
    open();
    await settle();
    const list = await screen.findByRole("list", { name: "Other devices" });
    const rows = within(list).getAllByRole("listitem");
    expect(rows).toHaveLength(2);
    expect(rows[0]).toHaveTextContent("Pixel 8 · Chrome");
    expect(rows[1]).toHaveTextContent("Pixel 8 · Chrome (2)");
    expect(rows[1]).toHaveTextContent("Not notified yet");
    await userEvent.click(screen.getByRole("button", { name: "Remove Pixel 8 · Chrome (2)" }));
    await waitFor(() => expect(within(list).getAllByRole("listitem")).toHaveLength(1));
    expect(notify).toHaveBeenCalledWith({ text: "Removed Pixel 8 · Chrome (2)" });
    await waitFor(() =>
      expect(
        api.calls.some(
          (c) => c.method === "DELETE" && c.url.endsWith("/api/push/subscriptions/dev-b"),
        ),
      ).toBe(true),
    );
  });

  test("a Remove the server refuses puts the row back with an inline error", async () => {
    browser({ existing: THIS.endpoint });
    server([THIS, ...others], {
      "DELETE /api/push/subscriptions/dev-b": () => json({ error: "boom" }, 500),
    });
    open();
    await settle();
    await userEvent.click(
      await screen.findByRole("button", { name: "Remove Pixel 8 · Chrome (2)" }),
    );
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Couldn't remove Pixel 8 · Chrome (2). Try again.",
    );
    expect(screen.getByRole("button", { name: "Remove Pixel 8 · Chrome (2)" })).toBeInTheDocument();
    expect(notify).not.toHaveBeenCalled();
  });

  test("Other devices is absent when this is the only device", async () => {
    browser({ existing: THIS.endpoint });
    server([THIS]);
    open();
    await settle();
    await screen.findByText("On for this device.");
    expect(screen.queryByText("Other devices")).not.toBeInTheDocument();
  });

  test("this device is never listed under Other devices", async () => {
    browser({ existing: THIS.endpoint });
    server([THIS, others[0] as Device]);
    open();
    await settle();
    const list = await screen.findByRole("list", { name: "Other devices" });
    expect(within(list).getAllByRole("listitem")).toHaveLength(1);
    expect(within(list).queryByText("Android phone · Chrome")).not.toBeInTheDocument();
  });

  test("a Remove for a device already removed elsewhere (404) leaves it removed with the toast", async () => {
    browser({ existing: THIS.endpoint });
    server([THIS, ...others], {
      "DELETE /api/push/subscriptions/dev-b": () => json({ error: "gone" }, 404),
    });
    open();
    await settle();
    await userEvent.click(
      await screen.findByRole("button", { name: "Remove Pixel 8 · Chrome (2)" }),
    );
    await waitFor(() =>
      expect(notify).toHaveBeenCalledWith({ text: "Removed Pixel 8 · Chrome (2)" }),
    );
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Remove Pixel 8 · Chrome (2)" }),
    ).not.toBeInTheDocument();
  });

  test("after turning off, Other devices doesn't list this device", async () => {
    browser({ existing: THIS.endpoint });
    const devices = [THIS, others[0] as Device];
    server(devices, {
      "DELETE /api/push/subscriptions/dev-this": () => {
        devices.splice(devices.indexOf(THIS), 1);
        return json(null, 204);
      },
    });
    open();
    await settle();
    const list = await screen.findByRole("list", { name: "Other devices" });
    expect(within(list).getAllByRole("listitem")).toHaveLength(1);
    await userEvent.click(theSwitch());
    expect(await screen.findByText(OFF_HELP)).toBeInTheDocument();
    const afterOff = () => screen.getByRole("list", { name: "Other devices" });
    await waitFor(() => expect(within(afterOff()).getAllByRole("listitem")).toHaveLength(1));
    expect(within(afterOff()).queryByText("Android phone · Chrome")).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Remove Android phone · Chrome" }),
    ).not.toBeInTheDocument();
  });

  test("while blocked, a cached row for this browser's own subscription is not another device", async () => {
    browser({ permission: "denied", ua: DESKTOP, existing: THIS.endpoint });
    server([THIS, others[0] as Device]);
    open();
    await settle();
    const list = await screen.findByRole("list", { name: "Other devices" });
    expect(within(list).getAllByRole("listitem")).toHaveLength(1);
    expect(within(list).queryByText("Android phone · Chrome")).not.toBeInTheDocument();
  });
});
