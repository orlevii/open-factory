import { act, fireEvent, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import {
  discovery,
  frameOf,
  fromFrame,
  msg,
  post,
  resetDb,
  setupShell,
  workspace,
} from "~/test-shell.tsx";
import { LOAD_TIMEOUT_MS } from "./workspace-frame.tsx";

beforeEach(resetDb);
afterEach(() => vi.useRealTimers());

const A = workspace("a.example", 0);
const ok = async () => ({ kind: "ok" as const, info: discovery("a.example") });
const down = async () => ({ kind: "unreachable" as const });

/** The frame fires `load`; fake timers from here on. */
function loadFrame() {
  vi.useFakeTimers();
  fireEvent.load(frameOf(A));
}
const advance = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));

describe("the frame load watchdog", () => {
  test("a server that answers discovery but whose frame never loads shows Unreachable only after the timeout", async () => {
    let answers = false;
    const { value, discover } = await setupShell("/w/a.example/", [A], async () =>
      answers ? ok() : down(),
    );
    loadFrame();
    await advance(19_999);
    expect(discover).not.toHaveBeenCalled();
    expect(screen.queryByRole("heading", { name: /Can't reach/ })).toBeNull();
    answers = false;
    await advance(1);
    expect(discover).toHaveBeenCalledTimes(1);
    expect(value().state.status["a.example"]).toBe("unreachable");
    expect(screen.getByRole("heading", { name: "Can't reach Team a.example." })).toBeVisible();
  });

  test("never paints over a 5xx page the server rendered", async () => {
    const { value, discover } = await setupShell("/w/a.example/", [A], ok);
    loadFrame();
    await advance(20_000);
    expect(discover).toHaveBeenCalledTimes(1);
    expect(value().state.status["a.example"]).toBe("loading");
    expect(screen.queryByRole("heading")).toBeNull();
    expect(frameOf(A)).toBeVisible();
    expect(frameOf(A)).not.toHaveAttribute("inert");
  });

  test("a frame that says ready in time never runs the watchdog", async () => {
    const { discover } = await setupShell("/w/a.example/", [A], down);
    loadFrame();
    await advance(10_000);
    post(msg("ready", { contract: { version: 1, min: 1 } }), fromFrame(A));
    await advance(60_000);
    expect(discover).not.toHaveBeenCalled();
  });

  test("a ready that arrives before load runs no recheck", async () => {
    const { discover } = await setupShell("/w/a.example/", [A], down);
    post(msg("ready", { contract: { version: 1, min: 1 } }), fromFrame(A));
    loadFrame();
    await advance(60_000);
    expect(discover).not.toHaveBeenCalled();
  });

  test("after an in-frame reload, the new document's load arms the ready timeout again", async () => {
    const { discover } = await setupShell("/w/a.example/", [A], down);
    loadFrame();
    post(msg("ready", { contract: { version: 1, min: 1 } }), fromFrame(A));
    fireEvent.load(frameOf(A));
    await advance(19_999);
    expect(discover).not.toHaveBeenCalled();
    await advance(1);
    expect(discover).toHaveBeenCalledTimes(1);
  });

  test("a recheck that resolves after signed-in doesn't mark the workspace unreachable", async () => {
    let answer: (r: { kind: "unreachable" }) => void = () => {};
    const { value, discover } = await setupShell(
      "/w/a.example/",
      [A],
      () => new Promise((resolve) => (answer = resolve)),
    );
    fireEvent.error(frameOf(A));
    await act(async () => {});
    expect(discover).toHaveBeenCalledTimes(1);
    post(msg("ready", { contract: { version: 1, min: 1 } }), fromFrame(A));
    post(msg("signed-in", { token: "t" }), fromFrame(A));
    await act(async () => answer({ kind: "unreachable" }));
    expect(value().state.status["a.example"]).toBe("ready");
    expect(screen.queryByRole("heading", { name: /Can't reach/ })).toBeNull();
  });

  test("a frame that never fires load or error (Firefox on a refused connection) shows Unreachable after the load timeout", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const { value, discover } = await setupShell("/w/a.example/", [A], down);
    await advance(LOAD_TIMEOUT_MS - 1);
    expect(discover).not.toHaveBeenCalled();
    await advance(1);
    expect(discover).toHaveBeenCalledTimes(1);
    expect(value().state.status["a.example"]).toBe("unreachable");
  });

  test("an iframe error runs the check at once", async () => {
    const { value, discover } = await setupShell("/w/a.example/", [A], down);
    fireEvent.error(frameOf(A));
    await act(async () => {});
    expect(discover).toHaveBeenCalledTimes(1);
    expect(value().state.status["a.example"]).toBe("unreachable");
  });

  test("an unreachable workspace retries by itself and reloads the frame when it is back", async () => {
    let up = false;
    const { value } = await setupShell("/w/a.example/", [A], async () => (up ? ok() : down()));
    vi.useFakeTimers();
    fireEvent.error(frameOf(A));
    await advance(0);
    expect(value().state.status["a.example"]).toBe("unreachable");
    const before = frameOf(A);
    up = true;
    await advance(5_000);
    expect(value().state.status["a.example"]).toBe("loading");
    expect(screen.queryByRole("heading", { name: /Can't reach/ })).toBeNull();
    expect(frameOf(A)).not.toBe(before);
  });
});
