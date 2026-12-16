import { act, fireEvent, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { closeSheet } from "@/features/sheets/sheet-store";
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
  fakeMatchMedia.install(false);
  mockApi({
    "GET /api/agents?ended=exclude": () => json({ agents: [], running: { count: 0 } }),
    "GET /api/agents?ended=only": () => json({ agents: [], more: false, running: { count: 0 } }),
  });
});
// Every test starts on a non-Apple platform; a test that needs a Mac says so.
const platform = vi.spyOn(navigator, "platform", "get");
const setPlatform = (name: string) => platform.mockReturnValue(name);
beforeEach(() => setPlatform("Linux x86_64"));
afterEach(() => act(() => closeSheet()));

async function shell() {
  renderApp("/inbox", alice);
  await screen.findByRole("heading", { level: 1, name: "Inbox" });
}
const press = (key: string, init: KeyboardEventInit = {}) =>
  fireEvent.keyDown(document.body, { key, ...init });
const keys = (shell: ReturnType<typeof embedShell>) => shell.sent().filter((m) => m.type === "key");

test("Cmd+2 is forwarded, and not acted on by the page, when the app owns the shortcuts", async () => {
  vi.spyOn(navigator, "platform", "get").mockReturnValue("MacIntel");
  const frame = embedShell({ shortcuts: true });
  await shell();
  const e = new KeyboardEvent("keydown", {
    key: "2",
    code: "Digit2",
    metaKey: true,
    cancelable: true,
    bubbles: true,
  });
  act(() => {
    document.body.dispatchEvent(e);
  });
  expect(keys(frame)).toEqual([expect.objectContaining({ type: "key", key: "2" })]);
  expect(e.defaultPrevented).toBe(true);
});

test("Ctrl+9 is forwarded too", async () => {
  const frame = embedShell({ shortcuts: true });
  await shell();
  press("9", { code: "Digit9", ctrlKey: true });
  expect(keys(frame)).toEqual([expect.objectContaining({ key: "9" })]);
});

test('the physical digit key is forwarded whatever the layout types (AZERTY Ctrl+1 is "&")', async () => {
  const frame = embedShell({ shortcuts: true });
  await shell();
  press("&", { code: "Digit1", ctrlKey: true });
  expect(keys(frame)).toEqual([expect.objectContaining({ type: "key", key: "1" })]);
});

test("Ctrl+2 on a Mac isn't forwarded; Cmd+2 is. Cmd+2 on Windows isn't forwarded", async () => {
  const frame = embedShell({ shortcuts: true });
  await shell();
  setPlatform("MacIntel");
  press("2", { code: "Digit2", ctrlKey: true });
  expect(keys(frame)).toEqual([]);
  press("2", { code: "Digit2", metaKey: true });
  expect(keys(frame)).toHaveLength(1);
  setPlatform("Win32");
  press("2", { code: "Digit2", metaKey: true });
  expect(keys(frame)).toHaveLength(1);
  press("2", { code: "Digit2", ctrlKey: true });
  expect(keys(frame)).toHaveLength(2);
});

test("nothing is forwarded when the app does not own the shortcuts", async () => {
  const frame = embedShell({ shortcuts: false });
  await shell();
  const e = new KeyboardEvent("keydown", {
    key: "2",
    code: "Digit2",
    metaKey: true,
    cancelable: true,
    bubbles: true,
  });
  act(() => {
    document.body.dispatchEvent(e);
  });
  expect(keys(frame)).toEqual([]);
  expect(e.defaultPrevented).toBe(false);
});

test("Cmd+K and other chords are never forwarded", async () => {
  const frame = embedShell({ shortcuts: true });
  await shell();
  press("k", { code: "KeyK", metaKey: true });
  press("0", { code: "Digit0", metaKey: true });
  press("2", { code: "Digit2", metaKey: true, shiftKey: true });
  press("2", { code: "Digit2", metaKey: true, altKey: true });
  press("2", { code: "Digit2" });
  expect(keys(frame)).toEqual([]);
});

test("in its own tab Cmd+2 is left alone", async () => {
  await shell();
  const e = new KeyboardEvent("keydown", {
    key: "2",
    code: "Digit2",
    metaKey: true,
    cancelable: true,
    bubbles: true,
  });
  act(() => {
    document.body.dispatchEvent(e);
  });
  expect(e.defaultPrevented).toBe(false);
});

test("the shortcuts sheet lists Switch workspace only when the app owns the shortcuts", async () => {
  embedShell({ shortcuts: true });
  await shell();
  press("?");
  const sheet = await screen.findByRole("dialog", { name: "Keyboard shortcuts" });
  expect(sheet).toHaveTextContent("Switch workspace");
});

test("an app that does not own them has no such row", async () => {
  embedShell({ shortcuts: false });
  await shell();
  press("?");
  const sheet = await screen.findByRole("dialog", { name: "Keyboard shortcuts" });
  expect(sheet).not.toHaveTextContent("Switch workspace");
});
