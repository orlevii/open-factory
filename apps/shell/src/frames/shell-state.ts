/**
 * The `shell-state` message (spec §5.4): what a frame needs to know about the shell around it. The shell answers a
 * frame's `ready` with it (after any `token`) and sends it again whenever one of its fields changes for that frame.
 */
import type { ShellToFrame } from "@brownie/shared";
import type { Workspace } from "~/lib/store.ts";

export type ShellStateMessage = Extract<ShellToFrame, { type: "shell-state" }>;
export type Insets = ShellStateMessage["insets"];
export type NotificationsState = ShellStateMessage["notifications"];

/** The parts of a shell-state that come from the page, not from the workspaces. */
export type ShellEnvironment = {
  theme: ShellStateMessage["theme"];
  insets: Insets;
  /** `document.visibilityState === "visible"`. */
  pageVisible: boolean;
  notifications: NotificationsState;
  /** Running as the installed app (`display-mode: standalone`). */
  installed: boolean;
};

const MAX_INSET = 200;
const MAX_COUNT = 1_000_000;

const clampInset = (n: number) => (Number.isFinite(n) ? Math.min(MAX_INSET, Math.max(0, n)) : 0);
const clampCount = (n: number) =>
  Number.isFinite(n) ? Math.min(MAX_COUNT, Math.max(0, Math.floor(n))) : 0;

export function buildShellState(
  input: ShellEnvironment & {
    /** The frame this message is for. */
    host: string;
    /** The workspace on screen, or null. */
    current: string | null;
    workspaces: readonly Pick<Workspace, "host" | "muted">[];
    unread: Readonly<Record<string, number>>;
  },
): ShellStateMessage {
  let others = 0;
  for (const w of input.workspaces) {
    if (w.host !== input.host && !w.muted) others += clampCount(input.unread[w.host] ?? 0);
  }
  return {
    type: "shell-state",
    theme: input.theme === "dark" ? "dark" : "light",
    insets: {
      top: clampInset(input.insets.top),
      right: clampInset(input.insets.right),
      bottom: clampInset(input.insets.bottom),
      left: clampInset(input.insets.left),
    },
    // Visible only on screen: the current frame, while the shell itself is visible (spec §5.4, P A6).
    visible: input.pageVisible && input.host === input.current,
    othersUnread: Math.min(MAX_COUNT, others),
    notifications: input.notifications,
    installed: input.installed,
    shortcuts: input.installed,
  };
}

const sameInsets = (a: Insets, b: Insets) =>
  a.top === b.top && a.right === b.right && a.bottom === b.bottom && a.left === b.left;

/** Two shell-states say the same thing: a frame is told again only when something changed. */
export function sameShellState(a: ShellStateMessage, b: ShellStateMessage): boolean {
  return (
    a.theme === b.theme &&
    a.visible === b.visible &&
    a.othersUnread === b.othersUnread &&
    a.notifications === b.notifications &&
    a.installed === b.installed &&
    a.shortcuts === b.shortcuts &&
    sameInsets(a.insets, b.insets)
  );
}

export function sameShellEnvironment(a: ShellEnvironment, b: ShellEnvironment): boolean {
  return (
    a.theme === b.theme &&
    a.pageVisible === b.pageVisible &&
    a.notifications === b.notifications &&
    a.installed === b.installed &&
    sameInsets(a.insets, b.insets)
  );
}

/** `<html data-theme>`, which theme-boot.js (and later the theme menu) sets. */
export function readTheme(): ShellStateMessage["theme"] {
  return document.documentElement.dataset.theme === "dark" ? "dark" : "light";
}

/** PR4 replaces this with the shell's own notification state ("on", "install-first"). */
export function readNotifications(): NotificationsState {
  if (typeof Notification === "undefined") return "unsupported";
  return Notification.permission === "denied" ? "blocked" : "off";
}

export function readInstalled(): boolean {
  return (
    typeof window.matchMedia === "function" &&
    window.matchMedia("(display-mode: standalone)").matches
  );
}

/** The safe-area insets, read from a probe element whose padding is `env(safe-area-inset-*)`. */
export function readInsets(probe: HTMLElement): Insets {
  const style = getComputedStyle(probe);
  const px = (v: string) => clampInset(Number.parseFloat(v));
  return {
    top: px(style.paddingTop),
    right: px(style.paddingRight),
    bottom: px(style.paddingBottom),
    left: px(style.paddingLeft),
  };
}

export function readEnvironment(probe: HTMLElement | null): ShellEnvironment {
  return {
    theme: readTheme(),
    insets: probe ? readInsets(probe) : { top: 0, right: 0, bottom: 0, left: 0 },
    pageVisible: document.visibilityState === "visible",
    notifications: readNotifications(),
    installed: readInstalled(),
  };
}
