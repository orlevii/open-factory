import { act, render } from "@testing-library/react";
import type { ReactElement } from "react";
import { afterEach } from "vitest";
import { type ShellState, setEmbeddedController, startEmbedded } from "@/lib/embedded";
import { discovery, env, fakeFrame, SHELL, shellState } from "./fake-shell";

afterEach(() => act(() => setEmbeddedController(null)));

/**
 * Puts the module in embedded mode as the real boot does (a fake framed window, `ready`, then the shell's first
 * `shell-state`), so a test renders both modes the same way. `state` overrides the shell's defaults.
 */
export function embedShell(state: Partial<ShellState> = {}) {
  const frame = fakeFrame(`?embed=${encodeURIComponent(SHELL)}&v=1`);
  const controller = startEmbedded({ shellOrigin: SHELL, v: 1 }, discovery, frame.win);
  if (!controller) throw new Error("the fake shell was not allowed");
  act(() => setEmbeddedController(controller));
  frame.receive(env({ type: "shell-state", ...shellState, ...state }));
  /** The shell sends a new state. */
  const sendState = (next: Partial<ShellState>) =>
    frame.receive(env({ type: "shell-state", ...shellState, ...state, ...next }));
  /** What the frame posted to the shell, after `ready`. */
  const sent = () => frame.posted.map((p) => p.data as { type: string; [k: string]: unknown });
  return { ...frame, controller, sendState, sent };
}

/** Renders `ui` embedded by the fake shell (`state` overrides its defaults). */
export function renderEmbedded(ui: ReactElement, state: Partial<ShellState> = {}) {
  const shell = embedShell(state);
  return { ...render(ui), ...shell };
}
