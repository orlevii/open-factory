import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { fakeMatchMedia } from "@/test/fake-match-media";
import { json, mockApi } from "@/test/mock-api";
import { type HintRecord, readHint } from "../install/hint-policy";

const ANDROID =
  "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Mobile Safari/537.36";
const TEXT = "Get notified when an agent writes to you, even when the app is closed.";
const KEY = "BAECA_r7_P0";
const oneDay: HintRecord = { days: ["2026-11-19"], dismissals: 0 };
const originalMatchMedia = window.matchMedia;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(2026, 10, 19, 15, 0));
  localStorage.clear();
  fakeMatchMedia.installWidth(390);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  window.matchMedia = originalMatchMedia;
});

function seed(record: HintRecord = oneDay) {
  localStorage.setItem("bwn-notify-hint", JSON.stringify(record));
}

type Opts = { standalone?: boolean; permission?: NotificationPermission; answer?: string };

/** Fakes only the browser's edges, then loads fresh stores the way the shell does. */
async function load(o: Opts = {}) {
  const sub = {
    endpoint: "https://push.example/new",
    toJSON: () => ({ endpoint: "https://push.example/new", keys: { p256dh: "p", auth: "a" } }),
    unsubscribe: async () => true,
  };
  const requestPermission = vi.fn(async () => o.answer ?? "granted");
  vi.stubGlobal("Notification", { permission: o.permission ?? "default", requestPermission });
  vi.stubGlobal("isSecureContext", true);
  vi.stubGlobal("PushManager", class {});
  vi.stubGlobal("navigator", {
    userAgent: ANDROID,
    maxTouchPoints: 0,
    standalone: o.standalone ?? true,
    serviceWorker: {
      ready: Promise.resolve({
        pushManager: { getSubscription: async () => null, subscribe: async () => sub },
      }),
    },
  });
  mockApi({
    "GET /api/push/key": () => json({ publicKey: KEY }),
    "GET /api/push/subscriptions": () => json({ devices: [] }),
    "POST /api/push/subscriptions": () =>
      json({ id: "d1", endpoint: sub.endpoint, deviceName: "Phone", lastNotifiedAt: null }, 201),
  });
  vi.resetModules();
  const install = await import("../install/install-state");
  install.startInstallWatch();
  const { NotifyStrip } = await import("./notify-strip");
  const { InstallStrip } = await import("../install/install-strip");
  return { NotifyStrip, InstallStrip, requestPermission };
}

const strip = () => screen.queryByRole("region", { name: "Suggestion" });

test("the installed app on a first launch shows Get notified … with Not now and Turn on", async () => {
  seed();
  const { NotifyStrip } = await load();
  render(<NotifyStrip />);
  expect(screen.getByRole("region", { name: "Suggestion" })).toHaveTextContent(TEXT);
  expect(screen.getByRole("button", { name: "Not now" })).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Turn on" })).toBeInTheDocument();
});

test.each([
  ["permission was answered", { permission: "denied" as const }, undefined],
  ["the hint is done", {}, { ...oneDay, done: true }],
  ["it is snoozed", {}, { ...oneDay, dismissals: 1, snoozedUntil: Date.now() + 1000 }],
] satisfies [string, Opts, HintRecord | undefined][])(
  "it stays away once %s",
  async (_name, opts, record) => {
    seed(record);
    const { NotifyStrip } = await load(opts);
    render(<NotifyStrip />);
    expect(strip()).toBeNull();
  },
);

test("Turn on runs the switch flow from the click", async () => {
  seed();
  const { NotifyStrip, requestPermission } = await load();
  render(<NotifyStrip />);
  await userEvent.click(screen.getByRole("button", { name: "Turn on" }));
  expect(requestPermission).toHaveBeenCalledTimes(1);
  await waitFor(() => expect(strip()).toBeNull());
  await waitFor(() => expect(readHint("bwn-notify-hint").done).toBe(true));
});

test("a denied prompt removes the strip", async () => {
  seed();
  const { NotifyStrip } = await load({ answer: "denied" });
  render(<NotifyStrip />);
  await userEvent.click(screen.getByRole("button", { name: "Turn on" }));
  await waitFor(() => expect(strip()).toBeNull());
});

test("Not now snoozes 14 days; the second time it is gone for good", async () => {
  seed();
  const first = await load();
  const mounted = render(<first.NotifyStrip />);
  await userEvent.click(screen.getByRole("button", { name: "Not now" }));
  expect(strip()).toBeNull();
  const record = readHint("bwn-notify-hint");
  expect(record.dismissals).toBe(1);
  expect(record.snoozedUntil).toBe(Date.now() + 14 * 86_400_000);
  mounted.unmount();

  vi.setSystemTime(Date.now() + 15 * 86_400_000);
  const second = await load();
  render(<second.NotifyStrip />);
  await userEvent.click(screen.getByRole("button", { name: "Not now" }));
  expect(readHint("bwn-notify-hint").done).toBe(true);
});

test("a browser tab never shows the notify strip", async () => {
  seed();
  const { NotifyStrip } = await load({ standalone: false });
  render(<NotifyStrip />);
  expect(strip()).toBeNull();
});

function offerInstall() {
  const e = new Event("beforeinstallprompt", { cancelable: true });
  Object.assign(e, {
    prompt: async () => {},
    userChoice: Promise.resolve({ outcome: "accepted" }),
  });
  act(() => void window.dispatchEvent(e));
}

test("in a browser tab only the install strip shows", async () => {
  seed();
  localStorage.setItem("bwn-install-hint", JSON.stringify({ days: ["a", "b"], dismissals: 0 }));
  const tab = await load({ standalone: false });
  offerInstall();
  render(
    <>
      <tab.InstallStrip />
      <tab.NotifyStrip />
    </>,
  );
  expect(screen.getAllByRole("region", { name: "Suggestion" })).toHaveLength(1);
  expect(screen.getByRole("region", { name: "Suggestion" })).toHaveTextContent(
    "Install Open Factory",
  );
});

test("in the installed app only the notify strip shows, even when an install offer arrives", async () => {
  seed();
  localStorage.setItem("bwn-install-hint", JSON.stringify({ days: ["a", "b"], dismissals: 0 }));
  const app = await load({ standalone: true });
  offerInstall();
  render(
    <>
      <app.InstallStrip />
      <app.NotifyStrip />
    </>,
  );
  expect(screen.getAllByRole("region", { name: "Suggestion" })).toHaveLength(1);
  expect(screen.getByRole("region", { name: "Suggestion" })).toHaveTextContent(TEXT);
});

test("a strip that becomes due after first paint does not appear in this visit", async () => {
  seed({ ...oneDay, done: true });
  const { NotifyStrip } = await load();
  const { turnOff } = await import("./push-state");
  render(<NotifyStrip />);
  seed();
  // Something else updates the store after the hint became due: the strip must stay as first decided.
  await act(() => turnOff());
  expect(strip()).toBeNull();
});

test("the very first launch of the installed app counts as the first day", async () => {
  const { NotifyStrip } = await load();
  render(<NotifyStrip />);
  expect(screen.getByRole("region", { name: "Suggestion" })).toHaveTextContent(TEXT);
});

test("a browser tab never counts a notify day", async () => {
  await load({ standalone: false });
  expect(readHint("bwn-notify-hint").days).toEqual([]);
});

test("a desktop-width window never shows the notify strip", async () => {
  seed();
  fakeMatchMedia.installWidth(1280);
  const { NotifyStrip } = await load();
  render(<NotifyStrip />);
  expect(strip()).toBeNull();
});
