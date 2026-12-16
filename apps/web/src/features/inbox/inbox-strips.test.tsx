import { act, cleanup, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { startInstallWatch } from "@/features/install/install-state";
import type { WsOptions } from "@/lib/ws";
import { fakeMatchMedia } from "@/test/fake-match-media";
import { json, mockApi } from "@/test/mock-api";
import { alice, renderApp } from "@/test/render-app";
import { embedShell } from "@/test/render-embedded";

vi.mock("@/lib/auth-client", () => ({ authClient: { getSession: vi.fn() } }));
vi.mock("@/lib/ws", () => ({
  connectWs: (_opts: WsOptions) => ({ close() {}, status: () => "connecting", send: () => true }),
}));

/** The local date `back` days ago, as the hints record a day of use. */
const day = (back: number) => {
  const d = new Date(Date.now() - back * 86_400_000);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};

beforeEach(() => {
  localStorage.clear();
  // A second day of use makes the install strip due.
  localStorage.setItem(
    "bwn-install-hint",
    JSON.stringify({ days: [day(1), day(0)], dismissals: 0 }),
  );
  fakeMatchMedia.installWidth(390);
  mockApi({
    "GET /api/inbox?": () => json({ chats: [], items: [], nextCursor: null }),
    "GET /api/inbox/unread-count": () => json({ count: 0 }),
  });
  startInstallWatch();
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  Reflect.deleteProperty(navigator, "standalone");
  Reflect.deleteProperty(navigator, "serviceWorker");
});

const NOTIFY = /Get notified when an agent writes to you/;

/**
 * The installed app on a first launch with push supported, no subscription and the browser not yet asked: the
 * notify strip is due.
 */
function installedApp() {
  Object.defineProperty(navigator, "standalone", { value: true, configurable: true });
  Object.defineProperty(navigator, "serviceWorker", {
    value: {
      ready: Promise.resolve({ pushManager: { getSubscription: async () => null } }),
      addEventListener() {},
      removeEventListener() {},
    },
    configurable: true,
  });
  vi.stubGlobal("isSecureContext", true);
  vi.stubGlobal("PushManager", class {});
  vi.stubGlobal("Notification", { permission: "default", requestPermission: vi.fn() });
  mockApi({
    "GET /api/inbox?": () => json({ chats: [], items: [], nextCursor: null }),
    "GET /api/inbox/unread-count": () => json({ count: 0 }),
    "GET /api/push/key": () => json({ publicKey: "BAECA_r7_P0" }),
    "GET /api/push/subscriptions": () => json({ devices: [] }),
  });
  // Installed: the install strip is over.
  localStorage.removeItem("bwn-install-hint");
  localStorage.setItem("bwn-notify-hint", JSON.stringify({ days: [day(0)], dismissals: 0 }));
}

async function inbox() {
  renderApp("/inbox", alice);
  await screen.findByRole("heading", { level: 1, name: "Inbox" });
  const e = new Event("beforeinstallprompt", { cancelable: true });
  Object.assign(e, {
    prompt: async () => {},
    userChoice: Promise.resolve({ outcome: "dismissed" }),
  });
  act(() => {
    window.dispatchEvent(e);
  });
}

test("in its own tab the inbox may suggest installing", async () => {
  // First paint decides, so the event must come before the page: render after it.
  const e = new Event("beforeinstallprompt", { cancelable: true });
  Object.assign(e, {
    prompt: async () => {},
    userChoice: Promise.resolve({ outcome: "dismissed" }),
  });
  window.dispatchEvent(e);
  renderApp("/inbox", alice);
  await screen.findByRole("heading", { level: 1, name: "Inbox" });
  expect(await screen.findByText(/Install Brownie for one-tap/)).toBeInTheDocument();
});

test("embedded, the inbox shows no install strip", async () => {
  embedShell();
  const e = new Event("beforeinstallprompt", { cancelable: true });
  Object.assign(e, {
    prompt: async () => {},
    userChoice: Promise.resolve({ outcome: "dismissed" }),
  });
  window.dispatchEvent(e);
  await inbox();
  expect(screen.queryByText(/Install Brownie for one-tap/)).toBeNull();
});

test("in the installed app the inbox may suggest notifications", async () => {
  installedApp();
  renderApp("/inbox", alice);
  expect(await screen.findByText(NOTIFY)).toBeInTheDocument();
});

test("embedded, the inbox shows no notify strip even when one would be due", async () => {
  installedApp();
  embedShell();
  renderApp("/inbox", alice);
  await screen.findByRole("heading", { level: 1, name: "Inbox" });
  expect(screen.queryByText(NOTIFY)).toBeNull();
});
