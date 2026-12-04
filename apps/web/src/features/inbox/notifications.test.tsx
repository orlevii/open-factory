import { burstsOf, type ChatRow } from "@open-factory/shared";
import { act, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { syncPush } from "@/features/notifications/push-state";
import { json, mockApi } from "@/test/mock-api";
import { refFor } from "@/test/refs";
import { useInboxNotifier } from "./notifications";

type Shown = { tag: string; data: { key?: unknown }; close: ReturnType<typeof vi.fn> };
const shownNotification = (key: unknown, tag: string): Shown => ({
  tag,
  data: { key },
  close: vi.fn(),
});

const chat: ChatRow = {
  agent: {
    ref: refFor("ada"),
    handle: "ada",
    displayName: "Ada",
    avatarVersion: null,
    color: null,
    kind: "persistent",
    status: "idle",
    archivedAt: null,
  },
  unread: 2,
  firstUnreadId: "ada-m1",
  latest: {
    messageId: "ada-m2",
    preview: "hello",
    createdAt: "2026-11-19T14:32:00.000Z",
    urgent: false,
  },
};
const live = burstsOf({ chats: [chat], items: [] })[0];
if (!live) throw new Error("fixture has no burst");

const FIREFOX = "Mozilla/5.0 (X11; Linux x86_64; rv:127.0) Gecko/20100101 Firefox/127.0";

/** The browser's edge: permission granted, this device's shown notifications, a held subscription or none. */
const postMessage = vi.fn();

async function device(shown: Shown[], held: boolean, chats: ChatRow[] = [chat]) {
  postMessage.mockClear();
  const sub = {
    endpoint: "https://push.example/e",
    options: { applicationServerKey: new Uint8Array([4, 1, 2]).buffer },
    toJSON: () => ({ endpoint: "https://push.example/e", keys: { p256dh: "p", auth: "a" } }),
    unsubscribe: vi.fn(async () => true),
  };
  vi.stubGlobal("Notification", { permission: "granted", requestPermission: vi.fn() });
  vi.stubGlobal("isSecureContext", true);
  vi.stubGlobal("PushManager", class {});
  vi.stubGlobal("navigator", {
    userAgent: FIREFOX,
    maxTouchPoints: 0,
    serviceWorker: {
      ready: Promise.resolve({
        pushManager: { getSubscription: async () => (held ? sub : null) },
        getNotifications: async () => shown,
        active: { postMessage },
      }),
    },
  });
  const api = mockApi({
    "GET /api/push/key": () => json({ publicKey: "BAEC" }),
    "GET /api/push/subscriptions": () =>
      json({
        devices: [
          { id: "d1", endpoint: sub.endpoint, deviceName: "Linux · Firefox", lastNotifiedAt: null },
        ],
      }),
    "GET /api/inbox?": () => json({ chats, items: [], nextCursor: null }),
  });
  await syncPush();
  api.calls.length = 0;
  return api;
}

const inboxCalls = (api: { calls: { url: string }[] }) =>
  api.calls.filter((c) => c.url.startsWith("/api/inbox"));

beforeEach(() => localStorage.setItem("of-push", "1"));
afterEach(() => {
  localStorage.clear();
  vi.unstubAllGlobals();
});

test("closes a notification whose burst is gone or was replaced, and keeps the live one", async () => {
  const kept = shownNotification(live.key, live.tag);
  const replaced = shownNotification(live.key, "an-older-tag");
  const gone = shownNotification("chat:someone-else", "chat:someone-else:m9");
  await device([kept, replaced, gone], true);
  renderHook(() => useInboxNotifier());
  await waitFor(() => expect(gone.close).toHaveBeenCalled());
  expect(replaced.close).toHaveBeenCalled();
  expect(kept.close).not.toHaveBeenCalled();
});

test("with push on, the worker is asked to report that it handles a dismiss", async () => {
  await device([], true);
  renderHook(() => useInboxNotifier());
  await waitFor(() => expect(postMessage).toHaveBeenCalledWith({ type: "report-dismissable" }));
});

test("the test notification is never closed", async () => {
  const test_ = shownNotification("test", "test");
  const gone = shownNotification("chat:gone", "chat:gone:m1");
  await device([test_, gone], true);
  renderHook(() => useInboxNotifier());
  await waitFor(() => expect(gone.close).toHaveBeenCalled());
  expect(test_.close).not.toHaveBeenCalled();
});

test("an inbox change checks again", async () => {
  const api = await device([], true);
  const { result } = renderHook(() => useInboxNotifier());
  await waitFor(() => expect(inboxCalls(api)).toHaveLength(1));
  act(() => result.current());
  await waitFor(() => expect(inboxCalls(api)).toHaveLength(2));
});

test("nothing is fetched or closed while the switch is off", async () => {
  localStorage.removeItem("of-push");
  const gone = shownNotification("chat:gone", "chat:gone:m1");
  const api = await device([gone], false);
  const { result } = renderHook(() => useInboxNotifier());
  act(() => result.current());
  await act(async () => {});
  expect(inboxCalls(api)).toEqual([]);
  expect(gone.close).not.toHaveBeenCalled();
});
