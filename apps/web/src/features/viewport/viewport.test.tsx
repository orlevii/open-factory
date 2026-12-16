import { act, render, screen, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { withMintedLinks } from "@/test/fake-links";
import { Viewport } from "./index";
import { useViewport } from "./viewport-context";

class FakeWs {
  static instances: FakeWs[] = [];
  static OPEN = 1;
  readyState = 0;
  onopen?: () => void;
  onclose?: (e: { code: number; reason: string }) => void;
  onmessage?: (e: { data: string }) => void;
  sent: unknown[] = [];
  closed = false;
  constructor(public url: string) {
    FakeWs.instances.push(this);
  }
  send = vi.fn((d: string) => {
    this.sent.push(JSON.parse(d));
  });
  close = vi.fn(() => {
    this.closed = true;
    this.readyState = 3;
  });
  open() {
    this.readyState = 1;
    this.onopen?.();
  }
  serve(m: unknown) {
    this.onmessage?.({ data: JSON.stringify(m) });
  }
  drop(code = 1006, reason = "") {
    this.readyState = 3;
    this.onclose?.({ code, reason });
  }
}
const sockets = () => FakeWs.instances;
const last = () => FakeWs.instances.at(-1) as FakeWs;

const drawImage = vi.fn();
let renders = 0;

function Reader() {
  const { state } = useViewport();
  renders++;
  return (
    <p>
      reader {state.gaveUp ? "gave-up" : state.browser.state} {state.aspect.toFixed(2)} {state.you}
    </p>
  );
}
function Canvas() {
  const { meta } = useViewport();
  return <canvas ref={meta.frameRef} aria-label="canvas" />;
}
function Grab({ onApi }: { onApi(a: ReturnType<typeof useViewport>): void }) {
  onApi(useViewport());
  return null;
}
function Probe({ children }: { children?: ReactNode }) {
  return <>{children}</>;
}

const agent = { ref: "agent-1", name: "Dev" };
const frame = (seq: number, w = 1280, h = 800) => ({
  type: "frame",
  seq,
  jpeg: btoa("jpeg"),
  width: w,
  height: h,
});
const awake = { type: "browser", state: "awake" };
const control = (you: "viewer" | "driver", extra: object = {}) => ({
  type: "control",
  phase: you === "driver" ? "driving" : "watching",
  driver: you === "driver" ? { ref: "me", name: "Me", since: "2026-12-03T10:00:00Z" } : null,
  you,
  ...extra,
});

/** A connect attempt mints its signed link first: let that settle, so the attempt's socket exists. */
const minted = () => act(async () => {});

async function setup(p: { browserView?: boolean } = {}) {
  const view = render(
    <Viewport.Provider agent={agent} available browserView={p.browserView ?? true}>
      <Probe>
        <Canvas />
        <Reader />
        <Viewport.Frame />
      </Probe>
    </Viewport.Provider>,
  );
  await minted();
  return view;
}
const flush = () => act(async () => {});

let hidden = false;
const setHidden = (v: boolean) => {
  hidden = v;
  document.dispatchEvent(new Event("visibilitychange"));
};

beforeEach(() => {
  FakeWs.instances = [];
  renders = 0;
  hidden = false;
  drawImage.mockClear();
  sessionStorage.clear();
  vi.stubGlobal("WebSocket", FakeWs);
  withMintedLinks();
  vi.stubGlobal(
    "createImageBitmap",
    vi.fn(async () => ({ close: vi.fn() })),
  );
  vi.stubGlobal("requestAnimationFrame", (cb: (t: number) => void) => {
    cb(0);
    return 1;
  });
  vi.stubGlobal("cancelAnimationFrame", vi.fn());
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({
    drawImage,
  } as unknown as CanvasRenderingContext2D);
  Object.defineProperty(document, "hidden", { configurable: true, get: () => hidden });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

test("a frame is drawn without re-rendering the view", async () => {
  await setup();
  // maxFps is inside the signed query, so the signature covers it.
  expect(last().url).toMatch(
    /^ws:\/\/[^/]+\/api\/agents\/agent-1\/viewport\?maxFps=\d+&uid=u1&sid=s1&exp=\d+&sig=sig\d+$/,
  );
  act(() => last().open());
  act(() => last().serve(control("viewer")));
  act(() => last().serve(frame(7)));
  await flush();
  const after = renders;
  act(() => last().serve(frame(8)));
  await flush();
  act(() => last().serve(frame(9)));
  await flush();
  expect(renders).toBe(after);
  expect(drawImage).toHaveBeenCalledTimes(3);
  expect(last().sent).toContainEqual({ type: "ack", seq: 7 });
  expect(last().sent).toContainEqual({ type: "ack", seq: 9 });
  expect(last().sent.filter((m) => (m as { type: string }).type === "ack")).toHaveLength(3);
});

test("only a changed width/height updates the aspect, which is remembered per agent", async () => {
  await setup();
  act(() => last().open());
  act(() => last().serve(awake));
  act(() => last().serve(frame(1, 1000, 500)));
  await flush();
  expect(screen.getByText(/reader awake 2\.00/)).toBeTruthy();
  expect(sessionStorage.getItem("viewport-aspect:agent-1")).toBe("2");
});

test("the aspect starts at the remembered value, else 16/10", async () => {
  sessionStorage.setItem("viewport-aspect:agent-1", "1.5");
  await setup();
  expect(screen.getByText(/reader connecting 1\.50/)).toBeTruthy();
});

test("the driver keeps the socket when switching to Chat", async () => {
  const { rerender } = await setup();
  act(() => last().open());
  act(() => last().serve(control("driver")));
  rerender(
    <Viewport.Provider agent={agent} available browserView={false}>
      <Reader />
    </Viewport.Provider>,
  );
  expect(sockets()).toHaveLength(1);
  expect(last().closed).toBe(false);
});

test("a viewer's socket closes when leaving the Browser view and when the tab is hidden", async () => {
  const { rerender } = await setup();
  const first = last();
  act(() => first.open());
  act(() => first.serve(control("viewer")));
  act(() => setHidden(true));
  expect(first.closed).toBe(true);
  await act(async () => setHidden(false));
  expect(sockets()).toHaveLength(2);
  const second = last();
  rerender(
    <Viewport.Provider agent={agent} available browserView={false}>
      <Reader />
    </Viewport.Provider>,
  );
  expect(second.closed).toBe(true);
});

test("a driver's socket stays open while the tab is hidden", async () => {
  await setup();
  act(() => last().open());
  act(() => last().serve(control("driver")));
  act(() => setHidden(true));
  expect(last().closed).toBe(false);
  expect(sockets()).toHaveLength(1);
});

test("a browser that goes to sleep replaces the image with its line, never a frozen frame", async () => {
  await setup();
  act(() => last().open());
  act(() => last().serve(awake));
  act(() => last().serve(frame(1)));
  await flush();
  expect(screen.getByLabelText("Live view of Dev's browser", { selector: "canvas" })).toBeVisible();
  act(() => last().serve({ type: "browser", state: "sleeping" }));
  expect(screen.getByRole("status")).toHaveTextContent("Dev's browser is sleeping");
  expect(screen.getByText(/reader sleeping/)).toBeTruthy();
  expect(
    screen.getByLabelText("Live view of Dev's browser", { selector: "canvas" }),
  ).not.toBeVisible();
});

test("the server's browser, tabs, focus and hit messages land in the state", async () => {
  let api: ReturnType<typeof useViewport> | undefined;
  render(
    <Viewport.Provider agent={agent} available browserView>
      <Grab onApi={(a) => (api = a)} />
    </Viewport.Provider>,
  );
  await minted();
  act(() => last().open());
  act(() => last().serve({ type: "browser", state: "unsupported", reason: "rootless" }));
  expect(api?.state.browser).toEqual({ state: "unsupported", reason: "rootless" });
  act(() => last().serve({ type: "browser", state: "starting", pulling: true }));
  const since = api?.state.browser.since;
  expect(api?.state.browser).toEqual({
    state: "starting",
    pulling: true,
    since: expect.any(String),
  });
  // Still the same start: its clock keeps the time it began.
  act(() => last().serve({ type: "browser", state: "starting" }));
  expect(api?.state.browser).toEqual({ state: "starting", since });
  act(() => last().serve(awake));
  const tabs = [
    { id: "t1", url: "https://example.com/", title: "Example" },
    { id: "t2", url: "https://other.example/", title: "Other" },
  ];
  act(() => last().serve({ type: "tabs", tabs, active: "t2" }));
  expect(api?.state.tabs).toEqual({ tabs, active: "t2" });
  const rect = { x: 1, y: 2, width: 3, height: 4 };
  act(() => last().serve({ type: "focus", editable: true, rect }));
  expect(api?.state.focus).toEqual({ editable: true, rect });
  act(() => last().serve({ type: "hit", editable: false }));
  expect(api?.state.hit).toEqual({ editable: false });
  // A browser that goes to sleep has no tabs to show; a woken one sends its own.
  act(() => last().serve({ type: "browser", state: "sleeping" }));
  expect(api?.state.tabs).toBeUndefined();
  expect(api?.state.focus).toBeUndefined();
});

test("the driver's tab, address, paste and hit commands are sent only while this window drives", async () => {
  let api: ReturnType<typeof useViewport> | undefined;
  render(
    <Viewport.Provider agent={agent} available browserView>
      <Grab onApi={(a) => (api = a)} />
    </Viewport.Provider>,
  );
  await minted();
  act(() => last().open());
  act(() => last().serve(control("viewer")));
  const all = () => {
    api?.actions.activateTab("t1");
    api?.actions.closeTab("t2");
    api?.actions.navigate("example.com");
    api?.actions.paste("hello");
    api?.actions.hit(10, 20);
  };
  act(all);
  expect(last().sent).toEqual([]);
  act(() => last().serve(control("driver")));
  act(() => last().serve({ type: "hit", editable: true }));
  act(all);
  expect(last().sent).toEqual([
    { type: "tab_activate", id: "t1" },
    { type: "tab_close", id: "t2" },
    { type: "navigate", url: "example.com" },
    { type: "paste", text: "hello" },
    { type: "hit", x: 10, y: 20 },
  ]);
  // A new question clears the last answer.
  expect(api?.state.hit).toBeUndefined();
});

test("the Browser setting turning off closes the socket for good: no reconnect", async () => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  await setup();
  act(() => last().open());
  act(() => last().drop(1000, "browser off"));
  await act(async () => void vi.advanceTimersByTime(60_000));
  expect(sockets()).toHaveLength(1);
});

test("a socket that reconnects drops the old tabs until the server sends the current ones", async () => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  let api: ReturnType<typeof useViewport> | undefined;
  render(
    <Viewport.Provider agent={agent} available browserView>
      <Grab onApi={(a) => (api = a)} />
      <Reader />
    </Viewport.Provider>,
  );
  await minted();
  act(() => last().open());
  act(() => last().serve(awake));
  act(() =>
    last().serve({
      type: "tabs",
      tabs: [{ id: "t1", url: "https://old.example/", title: "" }],
      active: "t1",
    }),
  );
  act(() => last().drop());
  expect(screen.getByText(/reader reconnecting/)).toBeTruthy();
  expect(api?.state.tabs).toBeUndefined();
  await act(async () => void vi.advanceTimersByTime(500));
  act(() => last().open());
  expect(api?.state.tabs).toBeUndefined();
  act(() => last().serve(awake));
  expect(screen.getByText(/reader awake/)).toBeTruthy();
});

test("a server control message updates the state", async () => {
  await setup();
  act(() => last().open());
  act(() => last().serve(control("driver", { idleAt: "2026-12-03T10:10:00Z" })));
  expect(screen.getByText(/driver$/)).toBeTruthy();
});

test("actions send protocol messages; input only while driving", async () => {
  let api: ReturnType<typeof useViewport> | undefined;
  render(
    <Viewport.Provider agent={agent} available browserView>
      <Grab onApi={(a) => (api = a)} />
    </Viewport.Provider>,
  );
  await minted();
  act(() => last().open());
  act(() => last().serve(control("viewer")));
  const input = { type: "key", event: "down", key: "a" } as const;
  act(() => api?.actions.send(input));
  expect(last().sent).toEqual([]);
  act(() => api?.actions.takeOver({ stopBackground: true }));
  act(() => api?.actions.keepalive());
  act(() => last().serve(control("driver")));
  act(() => api?.actions.send(input));
  act(() => api?.actions.handBack("done"));
  expect(last().sent).toEqual([
    { type: "take_over", stopBackground: true, device: expect.any(String) },
    { type: "keepalive" },
    input,
    { type: "hand_back", note: "done" },
  ]);
});

test("a take over names this browser for the audit, as Settings names devices", async () => {
  vi.spyOn(navigator, "userAgent", "get").mockReturnValue(
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
  );
  let api: ReturnType<typeof useViewport> | undefined;
  render(
    <Viewport.Provider agent={agent} available browserView>
      <Grab onApi={(a) => (api = a)} />
    </Viewport.Provider>,
  );
  await minted();
  act(() => last().open());
  act(() => api?.actions.takeOver());
  expect(last().sent).toEqual([{ type: "take_over", device: "Mac · Chrome" }]);
});

test("an unexpected close reconnects with capped backoff and stops on agent_ended", async () => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  await setup();
  const delays = [500, 1000, 2000, 4000, 8000, 15000, 15000];
  for (const [i, d] of delays.entries()) {
    act(() => last().open());
    act(() => last().drop());
    expect(screen.getByText(/reader reconnecting/)).toBeTruthy();
    const n = sockets().length;
    await act(async () => void vi.advanceTimersByTime(d - 1));
    expect(sockets().length, `attempt ${i} too early`).toBe(n);
    await act(async () => void vi.advanceTimersByTime(1));
    expect(sockets().length, `attempt ${i} late`).toBe(n + 1);
  }
  act(() => last().open());
  act(() => last().serve({ type: "handed_back", by: "x", reason: "agent_ended" }));
  const n = sockets().length;
  act(() => last().drop());
  await act(async () => void vi.advanceTimersByTime(60_000));
  expect(sockets()).toHaveLength(n);
});

test("each connect attempt mints its own link, the frame rate signed with it", async () => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  await setup();
  act(() => last().open());
  act(() => last().drop());
  await act(async () => void vi.advanceTimersByTime(500));
  const urls = sockets().map((w) => new URL(w.url));
  expect(urls).toHaveLength(2);
  for (const u of urls) {
    expect(u.pathname).toBe("/api/agents/agent-1/viewport");
    expect(u.searchParams.get("maxFps")).toMatch(/^\d+$/);
  }
  expect(urls[0]?.searchParams.get("sig")).not.toBe(urls[1]?.searchParams.get("sig"));
});

test("unmounted while its link is minted, no socket opens", async () => {
  const view = render(
    <Viewport.Provider agent={agent} available browserView>
      <Reader />
    </Viewport.Provider>,
  );
  view.unmount();
  await minted();
  expect(sockets()).toHaveLength(0);
});

test("a link that can't be minted is a failed attempt: retried, then given up", async () => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  vi.stubGlobal("fetch", async () => new Response("{}", { status: 503 }));
  await setup();
  for (let i = 0; i < 5; i++) await act(async () => void vi.advanceTimersByTime(20_000));
  expect(sockets()).toHaveLength(0);
  expect(screen.getByText(/reader gave-up/)).toBeTruthy();
});

test("the socket is closed on unmount and does not reconnect", async () => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  const { unmount } = await setup();
  const ws = last();
  act(() => ws.open());
  unmount();
  expect(ws.closed).toBe(true);
  ws.drop();
  await act(async () => void vi.advanceTimersByTime(60_000));
  expect(sockets()).toHaveLength(1);
});

test("without a shared browser or off the Browser view for a viewer, no socket opens", async () => {
  render(
    <Viewport.Provider agent={agent} available={false} browserView>
      <Reader />
    </Viewport.Provider>,
  );
  await waitFor(() => expect(sockets()).toHaveLength(0));
});

const acks = () =>
  last()
    .sent.filter((m) => (m as { type: string }).type === "ack")
    .map((m) => (m as { seq: number }).seq);

function deferRaf() {
  const queue: (() => void)[] = [];
  vi.stubGlobal("requestAnimationFrame", (cb: (t: number) => void) => {
    queue.push(() => cb(0));
    return queue.length;
  });
  return {
    pending: () => queue.length,
    fire: async () => {
      await act(async () => queue.shift()?.());
    },
  };
}

test("an ack is sent only after the frame's draw runs, in order", async () => {
  const raf = deferRaf();
  await setup();
  act(() => last().open());
  act(() => last().serve(frame(1)));
  await flush();
  expect(acks()).toEqual([]);
  await raf.fire();
  expect(drawImage).toHaveBeenCalledTimes(1);
  expect(acks()).toEqual([1]);
});

test("a frame that fails to decode is still acked", async () => {
  vi.stubGlobal(
    "createImageBitmap",
    vi.fn(async () => {
      throw new Error("bad jpeg");
    }),
  );
  const raf = deferRaf();
  await setup();
  act(() => last().open());
  act(() => last().serve(frame(1)));
  await flush();
  await raf.fire();
  expect(drawImage).not.toHaveBeenCalled();
  expect(acks()).toEqual([1]);
});

test("a draw that throws is acked and later frames still draw", async () => {
  drawImage.mockImplementationOnce(() => {
    throw new Error("lost context");
  });
  const raf = deferRaf();
  await setup();
  act(() => last().open());
  act(() => last().serve(frame(1)));
  await flush();
  await raf.fire();
  expect(acks()).toEqual([1]);
  act(() => last().serve(frame(2)));
  await flush();
  await raf.fire();
  expect(drawImage).toHaveBeenCalledTimes(2);
  expect(acks()).toEqual([1, 2]);
});

test("superseded frames are not drawn but every frame is acked in order", async () => {
  const raf = deferRaf();
  const close = vi.fn();
  vi.stubGlobal(
    "createImageBitmap",
    vi.fn(async () => ({ close })),
  );
  await setup();
  act(() => last().open());
  act(() => last().serve(frame(1)));
  await flush();
  act(() => last().serve(frame(2)));
  act(() => last().serve(frame(3)));
  await flush();
  await raf.fire();
  await flush();
  await raf.fire();
  expect(drawImage).toHaveBeenCalledTimes(1);
  expect(acks()).toEqual([1, 2, 3]);
  expect(close).toHaveBeenCalledTimes(2);
});

test("while the tab is hidden frames are not drawn but still acked", async () => {
  const raf = deferRaf();
  await setup();
  act(() => last().open());
  act(() => last().serve(control("driver")));
  act(() => setHidden(true));
  act(() => last().serve(frame(1)));
  act(() => last().serve(frame(2)));
  await flush();
  expect(raf.pending()).toBe(0);
  expect(drawImage).not.toHaveBeenCalled();
  expect(acks()).toEqual([1, 2]);
});

test("a driver's pending draw is acked, with the rest queued behind it, when the tab hides", async () => {
  const raf = deferRaf();
  await setup();
  act(() => last().open());
  act(() => last().serve(control("driver")));
  act(() => last().serve(frame(1)));
  await flush();
  act(() => last().serve(frame(2)));
  act(() => last().serve(frame(3)));
  await flush();
  expect(raf.pending()).toBe(1);
  expect(acks()).toEqual([]);
  act(() => setHidden(true));
  await flush();
  expect(drawImage).not.toHaveBeenCalled();
  expect(acks()).toEqual([1, 2, 3]);
});

test("the bitmap is closed when the tab hides while decoding", async () => {
  const close = vi.fn();
  let resolve: (b: { close: () => void }) => void = () => {};
  vi.stubGlobal(
    "createImageBitmap",
    vi.fn(() => new Promise((r) => (resolve = r))),
  );
  const raf = deferRaf();
  await setup();
  act(() => last().open());
  act(() => last().serve(control("driver")));
  act(() => last().serve(frame(1)));
  await flush();
  act(() => setHidden(true));
  await act(async () => resolve({ close }));
  await flush();
  expect(raf.pending()).toBe(0);
  expect(close).toHaveBeenCalledTimes(1);
  expect(acks()).toEqual([1]);
});

test("the bitmap is closed once when the tab hides while waiting for a frame", async () => {
  const close = vi.fn();
  vi.stubGlobal(
    "createImageBitmap",
    vi.fn(async () => ({ close })),
  );
  const raf = deferRaf();
  await setup();
  act(() => last().open());
  act(() => last().serve(control("driver")));
  act(() => last().serve(frame(1)));
  await flush();
  act(() => setHidden(true));
  await flush();
  expect(close).toHaveBeenCalledTimes(1);
  await raf.fire();
  expect(close).toHaveBeenCalledTimes(1);
  expect(drawImage).not.toHaveBeenCalled();
  expect(acks()).toEqual([1]);
});

test("teardown with a pending draw closes the bitmap and removes the visibility listener", async () => {
  const close = vi.fn();
  vi.stubGlobal(
    "createImageBitmap",
    vi.fn(async () => ({ close })),
  );
  const raf = deferRaf();
  const add = vi.spyOn(document, "addEventListener");
  const remove = vi.spyOn(document, "removeEventListener");
  const count = (spy: typeof add) =>
    spy.mock.calls.filter((c) => c[0] === "visibilitychange").length;
  const view = await setup();
  act(() => last().open());
  act(() => last().serve(frame(1)));
  await flush();
  expect(raf.pending()).toBe(1);
  const removedBefore = count(remove);
  view.unmount();
  await flush();
  expect(close).toHaveBeenCalledTimes(1);
  expect(count(remove)).toBeGreaterThan(removedBefore);
  expect(count(add)).toBe(count(remove));
  await raf.fire();
  expect(close).toHaveBeenCalledTimes(1);
  expect(drawImage).not.toHaveBeenCalled();
});

test("a frame queued behind a pending draw does not touch the next connection after teardown", async () => {
  const raf = deferRaf();
  let api: ReturnType<typeof useViewport> | undefined;
  render(
    <Viewport.Provider agent={agent} available browserView>
      <Grab onApi={(a) => (api = a)} />
      <Reader />
    </Viewport.Provider>,
  );
  await minted();
  act(() => last().open());
  act(() => last().serve(frame(1)));
  await flush();
  act(() => last().serve(frame(2)));
  await flush();
  const old = last();
  await act(async () => api?.actions.retry());
  expect(sockets()).toHaveLength(2);
  act(() => last().open());
  await raf.fire();
  await flush();
  expect(old.sent.filter((m) => (m as { type: string }).type === "ack")).toEqual([]);
  act(() => last().serve({ type: "browser", state: "unreachable" }));
  expect(screen.getByText(/reader unreachable/)).toBeTruthy();
  expect(last().sent).toEqual([]);
});

test("after five attempts that never open it gives up until retry", async () => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  let api: ReturnType<typeof useViewport> | undefined;
  render(
    <Viewport.Provider agent={agent} available browserView>
      <Grab onApi={(a) => (api = a)} />
      <Reader />
    </Viewport.Provider>,
  );
  await minted();
  for (let i = 0; i < 5; i++) {
    act(() => last().drop());
    await act(async () => void vi.advanceTimersByTime(20_000));
  }
  expect(sockets()).toHaveLength(5);
  expect(screen.getByText(/reader gave-up/)).toBeTruthy();
  await act(async () => api?.actions.retry());
  expect(sockets()).toHaveLength(6);
  expect(screen.getByText(/reader connecting/)).toBeTruthy();
  for (let i = 0; i < 4; i++) {
    act(() => last().drop());
    await act(async () => void vi.advanceTimersByTime(20_000));
  }
  expect(sockets()).toHaveLength(10);
});

test("a server that opens then closes keeps backing off; a stable socket resets it", async () => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  await setup();
  act(() => last().open());
  act(() => last().serve(control("viewer")));
  act(() => last().drop());
  await act(async () => void vi.advanceTimersByTime(500));
  expect(sockets()).toHaveLength(2);
  act(() => last().open());
  act(() => last().serve(control("viewer")));
  act(() => last().drop());
  await act(async () => void vi.advanceTimersByTime(999));
  expect(sockets()).toHaveLength(2);
  await act(async () => void vi.advanceTimersByTime(1));
  expect(sockets()).toHaveLength(3);
  act(() => last().open());
  await act(async () => void vi.advanceTimersByTime(5_000));
  act(() => last().drop());
  await act(async () => void vi.advanceTimersByTime(500));
  expect(sockets()).toHaveLength(4);
});

test("a reconnecting driver reads as viewer, and the browser's state after reconnect is the server's", async () => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  await setup();
  act(() => last().open());
  act(() => last().serve(control("driver")));
  act(() => last().serve(awake));
  act(() => last().serve(frame(1)));
  await act(async () => {});
  expect(screen.getByText(/driver$/)).toBeTruthy();
  act(() => last().drop());
  expect(screen.getByText(/viewer$/)).toBeTruthy();
  await act(async () => void vi.advanceTimersByTime(500));
  expect(sockets()).toHaveLength(2);
  act(() => last().open());
  act(() => last().serve({ type: "browser", state: "unreachable" }));
  expect(screen.getByText(/reader unreachable/)).toBeTruthy();
});

test("the canvas label falls back to the agent ref before the name loads", async () => {
  render(
    <Viewport.Provider agent={{ ref: "agent-1", name: "" }} available browserView>
      <Viewport.Frame />
    </Viewport.Provider>,
  );
  expect(
    screen.getByLabelText("Live view of agent-1's browser", { selector: "canvas" }),
  ).toBeTruthy();
});

test("a late message from the previous agent's socket never lands in the new agent's state", async () => {
  const { rerender } = await setup();
  const a = last();
  act(() => a.open());
  act(() => a.serve(control("viewer")));
  rerender(
    <Viewport.Provider agent={{ ref: "agent-2", name: "Other" }} available browserView>
      <Canvas />
      <Reader />
      <Viewport.Frame />
    </Viewport.Provider>,
  );
  await minted();
  const b = last();
  expect(b).not.toBe(a);
  expect(a.closed).toBe(true);
  act(() => a.serve(awake));
  act(() => a.serve(control("driver")));
  act(() =>
    a.serve({
      type: "tabs",
      tabs: [{ id: "t", url: "https://old.example/", title: "Old" }],
      active: "t",
    }),
  );
  act(() => a.open());
  await flush();
  expect(screen.getByText(/reader connecting 1\.60 viewer/)).toBeTruthy();
  expect(screen.queryByLabelText(/Old/)).toBeNull();
});
