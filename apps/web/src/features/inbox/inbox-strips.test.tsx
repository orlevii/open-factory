import { act, screen } from "@testing-library/react";
import { beforeEach, expect, test, vi } from "vitest";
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

beforeEach(() => {
  localStorage.clear();
  // A second day of use makes the install strip due.
  const day = (back: number) => {
    const d = new Date(Date.now() - back * 86_400_000);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  };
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
  await new Promise((r) => setTimeout(r, 200));
  expect(screen.queryByText(/Install Brownie for one-tap/)).toBeInTheDocument();
});

test("embedded, the inbox shows no install or notify strip", async () => {
  embedShell();
  const e = new Event("beforeinstallprompt", { cancelable: true });
  Object.assign(e, {
    prompt: async () => {},
    userChoice: Promise.resolve({ outcome: "dismissed" }),
  });
  window.dispatchEvent(e);
  await inbox();
  await new Promise((r) => setTimeout(r, 200));
  expect(screen.queryByText(/Install Brownie for one-tap/)).toBeNull();
});
