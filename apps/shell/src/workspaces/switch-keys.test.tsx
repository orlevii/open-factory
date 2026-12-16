import { act, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import {
  fromFrame,
  msg,
  post,
  resetDb,
  setInstalled,
  setupShell,
  workspace,
} from "~/test-shell.tsx";

beforeEach(resetDb);

const A = workspace("a.example", 0);
const B = workspace("b.example", 1, { lastPath: "/inbox" });
const C = workspace("c.example", 2);

/** `navigator.platform` for this test (jsdom has no userAgentData). */
function setPlatform(platform: string) {
  Object.defineProperty(navigator, "platform", { value: platform, configurable: true });
}
afterEach(() => {
  delete (navigator as { platform?: string }).platform;
});

const ready = (w: typeof A) =>
  post(msg("ready", { contract: { version: 1, min: 1 } }), fromFrame(w));
/** A key event on the shell's own page (focus in the rail, the Add page, anywhere but a frame). */
function press(init: KeyboardEventInit) {
  const e = new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...init });
  act(() => {
    document.body.dispatchEvent(e);
  });
  return e;
}

describe("the frame's key message", () => {
  test("from the workspace on screen, installed, it switches to the nth workspace", async () => {
    setInstalled(true);
    setPlatform("MacIntel");
    const { history } = await setupShell("/w/a.example/", [A, B, C]);
    ready(A);
    post(msg("key", { key: "2" }), fromFrame(A));
    expect(history.location.pathname).toBe("/w/b.example/inbox");
  });

  test("it works the same on Windows and Linux", async () => {
    setInstalled(true);
    setPlatform("Win32");
    const { history } = await setupShell("/w/a.example/", [A, B, C]);
    ready(A);
    post(msg("key", { key: "3" }), fromFrame(A));
    expect(history.location.pathname).toBe("/w/c.example/");
  });

  test("a hidden frame cannot switch the shell", async () => {
    setInstalled(true);
    setPlatform("MacIntel");
    const { history, value } = await setupShell("/w/b.example/", [A, B, C]);
    ready(B);
    act(() => value().actions.open("a.example"));
    expect(history.location.pathname).toBe("/w/a.example/");
    // B is still live (hidden) and not on screen.
    expect(value().state.live).toContain("b.example");
    post(msg("key", { key: "3" }), fromFrame(B));
    expect(history.location.pathname).toBe("/w/a.example/");
  });

  test("in a browser tab (not installed) it is dropped: the shell doesn't own the shortcuts", async () => {
    setPlatform("MacIntel");
    const { history } = await setupShell("/w/a.example/", [A, B, C]);
    ready(A);
    post(msg("key", { key: "2" }), fromFrame(A));
    expect(history.location.pathname).toBe("/w/a.example/");
  });

  test("a digit past the last workspace is dropped", async () => {
    setInstalled(true);
    setPlatform("MacIntel");
    const { history } = await setupShell("/w/a.example/", [A, B, C]);
    ready(A);
    post(msg("key", { key: "4" }), fromFrame(A));
    post(msg("key", { key: "9" }), fromFrame(A));
    expect(history.location.pathname).toBe("/w/a.example/");
  });

  test("a frame cannot name the host or path it switches to", async () => {
    setInstalled(true);
    setPlatform("MacIntel");
    const { history } = await setupShell("/w/a.example/", [A, B, C]);
    ready(A);
    post(
      msg("key", { key: "2", host: "c.example", path: "/evil", metaKey: false, ctrlKey: true }),
      fromFrame(A),
    );
    // The second workspace, at its own last path: nothing the frame added was read.
    expect(history.location.pathname).toBe("/w/b.example/inbox");
  });

  test("a key the contract doesn't allow is dropped", async () => {
    setInstalled(true);
    setPlatform("MacIntel");
    const { history } = await setupShell("/w/a.example/", [A, B, C]);
    ready(A);
    for (const key of ["0", "10", "²", "２", "Digit2", 2]) post(msg("key", { key }), fromFrame(A));
    expect(history.location.pathname).toBe("/w/a.example/");
  });
});

describe("open-notifications", () => {
  test("the frame on screen opens the Notifications sheet, at any width", async () => {
    const { history, value } = await setupShell("/w/a.example/", [A, B]);
    ready(A);
    post(msg("open-notifications"), fromFrame(A));
    expect(await screen.findByRole("dialog", { name: "Notifications" })).toBeVisible();
    expect(history.location.pathname).toBe("/w/a.example/");
    expect(value().state.notificationsOpen).toBe(true);
    expect(value().state.switcherOpen).toBe(false);
  });

  test("a frame that isn't on screen can't", async () => {
    const { value } = await setupShell("/w/a.example/", [A, B]);
    ready(A);
    await act(async () => value().actions.open("b.example"));
    await screen.findByTitle(B.name);
    post(msg("open-notifications"), fromFrame(A));
    await act(async () => {});
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(value().state.notificationsOpen).toBe(false);
  });
});

describe("the shell's own keydown", () => {
  test("⌘2 on a Mac switches, and only then is the browser's default stopped", async () => {
    setInstalled(true);
    setPlatform("MacIntel");
    const { history } = await setupShell("/w/a.example/", [A, B, C]);
    const e = press({ key: "2", code: "Digit2", metaKey: true });
    expect(e.defaultPrevented).toBe(true);
    expect(history.location.pathname).toBe("/w/b.example/inbox");
  });

  test("Ctrl+2 on a Mac is not a switch, and is left alone", async () => {
    setInstalled(true);
    setPlatform("MacIntel");
    const { history } = await setupShell("/w/a.example/", [A, B, C]);
    const e = press({ key: "2", code: "Digit2", ctrlKey: true });
    expect(e.defaultPrevented).toBe(false);
    expect(history.location.pathname).toBe("/w/a.example/");
  });

  test("Ctrl+2 on Linux switches; ⌘2 there doesn't", async () => {
    setInstalled(true);
    setPlatform("Linux x86_64");
    const { history } = await setupShell("/w/a.example/", [A, B, C]);
    expect(press({ key: "2", code: "Digit2", metaKey: true }).defaultPrevented).toBe(false);
    expect(history.location.pathname).toBe("/w/a.example/");
    expect(press({ key: "3", code: "Digit3", ctrlKey: true }).defaultPrevented).toBe(true);
    expect(history.location.pathname).toBe("/w/c.example/");
  });

  test("in a browser tab the browser keeps them", async () => {
    setPlatform("MacIntel");
    const { history } = await setupShell("/w/a.example/", [A, B, C]);
    expect(press({ key: "2", code: "Digit2", metaKey: true }).defaultPrevented).toBe(false);
    expect(history.location.pathname).toBe("/w/a.example/");
  });

  test("the physical digit row, whatever the layout types: AZERTY's ⌘& is ⌘1, the numpad is nothing", async () => {
    setInstalled(true);
    setPlatform("MacIntel");
    const { history } = await setupShell("/w/b.example/", [A, B, C]);
    expect(press({ key: "2", code: "Numpad2", metaKey: true }).defaultPrevented).toBe(false);
    expect(press({ key: "²", code: "Backquote", metaKey: true }).defaultPrevented).toBe(false);
    expect(history.location.pathname).toBe("/w/b.example/");
    expect(press({ key: "&", code: "Digit1", metaKey: true }).defaultPrevented).toBe(true);
    expect(history.location.pathname).toBe("/w/a.example/");
  });

  test("with Shift or Alt, or held down (repeat), it is not a switch", async () => {
    setInstalled(true);
    setPlatform("MacIntel");
    const { history } = await setupShell("/w/a.example/", [A, B, C]);
    expect(
      press({ key: "2", code: "Digit2", metaKey: true, shiftKey: true }).defaultPrevented,
    ).toBe(false);
    expect(press({ key: "2", code: "Digit2", metaKey: true, altKey: true }).defaultPrevented).toBe(
      false,
    );
    expect(press({ key: "2", code: "Digit2", metaKey: true, repeat: true }).defaultPrevented).toBe(
      false,
    );
    expect(history.location.pathname).toBe("/w/a.example/");
  });

  test("past the last workspace it is left alone", async () => {
    setInstalled(true);
    setPlatform("MacIntel");
    const { history } = await setupShell("/w/a.example/", [A, B]);
    expect(press({ key: "3", code: "Digit3", metaKey: true }).defaultPrevented).toBe(false);
    expect(history.location.pathname).toBe("/w/a.example/");
  });

  test("the one on screen is handled and stays", async () => {
    setInstalled(true);
    setPlatform("MacIntel");
    const { history } = await setupShell("/w/a.example/", [A, B]);
    expect(press({ key: "1", code: "Digit1", metaKey: true }).defaultPrevented).toBe(true);
    expect(history.location.pathname).toBe("/w/a.example/");
  });

  test("it works on the Add page too (no frame has focus)", async () => {
    setInstalled(true);
    setPlatform("MacIntel");
    const { history } = await setupShell("/add", [A, B]);
    expect(press({ key: "2", code: "Digit2", metaKey: true }).defaultPrevented).toBe(true);
    expect(history.location.pathname).toBe("/w/b.example/inbox");
  });
});
