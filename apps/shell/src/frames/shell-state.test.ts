import { shellToFrameSchema } from "@brownie/shared";
import { afterEach, describe, expect, test, vi } from "vitest";
import {
  buildShellState,
  readEnvironment,
  readInsets,
  readNotifications,
  type ShellEnvironment,
} from "./shell-state.ts";

const env: ShellEnvironment = {
  theme: "dark",
  insets: { top: 47, right: 0, bottom: 34, left: 0 },
  pageVisible: true,
  notifications: "off",
  installed: false,
};
const workspaces = [
  { host: "a.example", muted: false },
  { host: "b.example", muted: false },
  { host: "c.example", muted: true },
];

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("buildShellState", () => {
  test("only the current frame is visible while the shell is", () => {
    const input = { ...env, current: "a.example", workspaces, unread: {} };
    expect(buildShellState({ ...input, host: "a.example" }).visible).toBe(true);
    expect(buildShellState({ ...input, host: "b.example" }).visible).toBe(false);
  });

  test("hidden shell tells every frame it is not visible", () => {
    const input = { ...env, pageVisible: false, current: "a.example", workspaces, unread: {} };
    for (const w of workspaces)
      expect(buildShellState({ ...input, host: w.host }).visible).toBe(false);
  });

  test("othersUnread sums the other, unmuted workspaces only", () => {
    const unread = { "a.example": 3, "b.example": 4, "c.example": 100 };
    const input = { ...env, current: "a.example", workspaces, unread };
    expect(buildShellState({ ...input, host: "a.example" }).othersUnread).toBe(4);
    expect(buildShellState({ ...input, host: "b.example" }).othersUnread).toBe(3);
    expect(buildShellState({ ...input, host: "c.example" }).othersUnread).toBe(7);
  });

  test("every value is clamped into the contract, so the message always parses", () => {
    const msg = buildShellState({
      ...env,
      insets: { top: Number.NaN, right: -4, bottom: 900, left: 12.5 },
      host: "a.example",
      current: "a.example",
      workspaces,
      unread: { "b.example": 999_999, "c.example": 0, "a.example": 0, "x.example": 5 },
    });
    expect(msg.insets).toEqual({ top: 0, right: 0, bottom: 200, left: 12.5 });
    const many = buildShellState({
      ...env,
      host: "a.example",
      current: "a.example",
      workspaces: [...workspaces, { host: "d.example", muted: false }],
      unread: { "b.example": 999_999, "d.example": 999_999 },
    });
    expect(many.othersUnread).toBe(1_000_000);
    expect(shellToFrameSchema.safeParse({ ...msg }).success).toBe(true);
    expect(shellToFrameSchema.safeParse({ ...many }).success).toBe(true);
  });

  test("shortcuts belong to the installed app", () => {
    const input = { ...env, host: "a.example", current: "a.example", workspaces, unread: {} };
    expect(buildShellState({ ...input, installed: true })).toMatchObject({
      type: "shell-state",
      theme: "dark",
      installed: true,
      shortcuts: true,
      notifications: "off",
    });
    expect(buildShellState(input)).toMatchObject({ installed: false, shortcuts: false });
  });
});

describe("readNotifications", () => {
  /** A browser with service workers and push, so only the permission and the device switch decide. */
  const browser = (permission: string | undefined) => {
    vi.stubGlobal("Notification", permission === undefined ? undefined : { permission });
    vi.stubGlobal("PushManager", class {});
    Object.defineProperty(navigator, "serviceWorker", { value: {}, configurable: true });
  };
  afterEach(() => {
    Reflect.deleteProperty(navigator, "serviceWorker");
  });

  test("no Notification is unsupported, denied is blocked, granted with the switch on is on", () => {
    browser(undefined);
    expect(readNotifications(true)).toBe("unsupported");
    browser("denied");
    expect(readNotifications(false)).toBe("blocked");
    expect(readNotifications(true)).toBe("blocked");
    browser("granted");
    expect(readNotifications(true)).toBe("on");
    expect(readNotifications(false)).toBe("off");
    browser("default");
    expect(readNotifications(true)).toBe("off");
  });
});

describe("readInsets", () => {
  test("reads the probe's padding in px, and anything unreadable is 0", () => {
    const probe = document.createElement("div");
    probe.style.paddingTop = "47px";
    probe.style.paddingBottom = "34px";
    document.body.append(probe);
    expect(readInsets(probe)).toEqual({ top: 47, right: 0, bottom: 34, left: 0 });
    probe.remove();
  });
});

describe("installed", () => {
  const mode = (m: string) =>
    vi
      .spyOn(window, "matchMedia")
      .mockImplementation(
        (q: string) =>
          ({ matches: q === `(display-mode: ${m})`, media: q }) as unknown as MediaQueryList,
      );

  test("a window-controls-overlay app is installed and owns the shortcuts, like a standalone one", () => {
    for (const m of ["standalone", "window-controls-overlay"]) {
      mode(m);
      const read = readEnvironment(null, false);
      expect(read.installed).toBe(true);
      expect(
        buildShellState({
          ...read,
          host: "a.example",
          current: "a.example",
          workspaces,
          unread: {},
        }),
      ).toMatchObject({ installed: true, shortcuts: true });
    }
  });

  test("a browser tab is not", () => {
    mode("browser");
    expect(readEnvironment(null, false).installed).toBe(false);
  });
});
