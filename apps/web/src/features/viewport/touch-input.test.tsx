import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { TooltipProvider } from "@/components/ui/tooltip";
import { type Session, sessionQueryOptions } from "@/lib/session";
import { fakeMatchMedia } from "@/test/fake-match-media";
import { Viewport } from "./index";
import { frameMessage, lastWs, stubViewportGlobals } from "./testing/fake-ws";

const agent = { ref: "agent-1", name: "Dev" };
const me = { ref: "me", name: "Or Levi" };
const ago = (ms: number) => new Date(Date.now() - ms).toISOString();

/** The strip and the frame; `touch` makes the pointer coarse (a phone). */
function setup({ touch = false } = {}) {
  fakeMatchMedia.install(false, { coarse: touch });
  const qc = new QueryClient();
  const session: Session = {
    user: { id: "u1", name: me.name, handle: "or", email: "or@example.com", ref: me.ref },
  };
  qc.setQueryData(sessionQueryOptions.queryKey, session);
  render(
    <QueryClientProvider client={qc}>
      <TooltipProvider>
        <Viewport.Provider agent={agent} available browserView>
          <Viewport.Strip />
          <Viewport.Frame />
        </Viewport.Provider>
      </TooltipProvider>
    </QueryClientProvider>,
  );
  act(() => lastWs().open());
}
const serve = (m: unknown) => act(() => lastWs().serve(m));
const control = (o: object) => serve({ type: "control", viewers: { count: 0, names: [] }, ...o });
const drive = () =>
  control({ phase: "driving", driver: { ...me, since: ago(1_000) }, you: "driver" });
const watch = () => control({ phase: "watching", driver: null, you: "viewer" });
const input = () => lastWs().sent.filter((m) => m.type === "key" || m.type === "mouse");
const box = () => screen.getByRole("application", { name: "Dev's browser" });
const strip = () => screen.getByRole("region", { name: "Browser control" });
const zoomToggle = () => within(strip()).getByRole("button", { name: "Zoom" });

/** The frame box's on-screen rect (the canvas's untransformed box), at the page's top-left. */
function boxRect(width: number, height: number) {
  const el = screen.getByRole("application", { name: "Dev's browser" });
  vi.spyOn(el, "getBoundingClientRect").mockReturnValue({
    left: 0,
    top: 0,
    width,
    height,
    right: width,
    bottom: height,
    x: 0,
    y: 0,
    toJSON: () => ({}),
  });
}

/** A live 1280x800 frame in a 640x400 box at the page's top-left: fit is 0.5, no letterbox. */
async function live() {
  serve({ type: "browser", state: "awake" });
  await act(async () => lastWs().serve(frameMessage(1)));
  const canvas = await screen.findByRole("img", { name: "Live view of Dev's browser" });
  await vi.waitFor(() => expect((canvas as HTMLCanvasElement).width).toBe(1280));
  boxRect(640, 400);
  vi.useFakeTimers();
}

const at = (x: number, y: number) => [{ identifier: 0, clientX: x, clientY: y }];
/** One finger down, moved through `path`, and lifted; each event fired at the frame box. */
function gesture(...path: [number, number][]) {
  const [first, ...rest] = path as [[number, number], ...[number, number][]];
  const el = box();
  fireEvent.touchStart(el, { touches: at(...first), changedTouches: at(...first) });
  for (const p of rest) fireEvent.touchMove(el, { touches: at(...p), changedTouches: at(...p) });
  const end = path.at(-1) as [number, number];
  return fireEvent.touchEnd(el, { touches: [], changedTouches: at(...end) });
}
const tap = (x: number, y: number) => gesture([x, y]);
const click = (x: number, y: number) => [
  { type: "mouse", event: "press", x, y, button: "left", clicks: 1 },
  { type: "mouse", event: "release", x, y, button: "left", clicks: 1 },
];
const later = (ms = 300) => act(() => vi.advanceTimersByTime(ms));

const matchMedia = window.matchMedia;
beforeEach(() => stubViewportGlobals());
afterEach(() => {
  window.matchMedia = matchMedia;
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

test("a tap at fit clicks the mapped point", async () => {
  setup();
  drive();
  await live();
  // The tap's default is prevented, so no emulated mouse click follows it (and keeps the keyboard up).
  expect(tap(100, 50)).toBe(false);
  later();
  expect(input()).toEqual(click(200, 100));
});

test("double-tap zooms to 2.5x and a tap then maps through the zoom", async () => {
  setup();
  drive();
  await live();
  tap(100, 50);
  later(150);
  tap(102, 51);
  later();
  // The double-tap is the zoom, never a click.
  expect(input()).toEqual([]);
  // Zoomed 2.5x around (102, 51): the box point (300, 200) is the image's (300+153, 200+76.5)/2.5.
  tap(300, 200);
  later();
  expect(input()).toEqual(click(362, 221));
  // A double-tap again goes back to fit.
  tap(300, 200);
  later(100);
  tap(300, 200);
  later();
  tap(300, 200);
  later();
  expect(input().slice(2)).toEqual(click(600, 400));
});

test("a drag at fit sends wheel, and pans when zoomed", async () => {
  setup();
  drive();
  await live();
  // Up by 40 then 20 box px within one frame: the page scrolls down 1:1 under the finger (fit 0.5), at
  // the grab point, as one wheel.
  expect(gesture([100, 100], [100, 60], [100, 40])).toBe(false);
  later();
  expect(input()).toEqual([
    { type: "mouse", event: "wheel", x: 200, y: 200, deltaX: 0, deltaY: 120 },
  ]);
  // Zoomed at the top-left corner (translate 0, 0): a drag pans the local view and sends nothing.
  tap(0, 0);
  later(100);
  tap(0, 0);
  later();
  gesture([300, 200], [250, 180]);
  later();
  expect(input()).toHaveLength(1);
  // Panned by (-50, -20): (300, 200) is the image's (350, 220)/2.5.
  tap(300, 200);
  later();
  expect(input().slice(1)).toEqual(click(280, 176));
});

test("a pan stops at the image's edge", async () => {
  setup();
  drive();
  await live();
  tap(0, 0);
  later(100);
  tap(0, 0);
  later();
  // Already at the left and top edges: dragging right and down can't show past them.
  gesture([100, 100], [400, 300]);
  tap(100, 100);
  later();
  expect(input()).toEqual(click(80, 80));
});

test("a long press, a cancelled touch and a second finger send nothing", async () => {
  setup();
  drive();
  await live();
  const el = box();
  fireEvent.touchStart(el, { touches: at(100, 50), changedTouches: at(100, 50) });
  later(600);
  fireEvent.touchEnd(el, { touches: [], changedTouches: at(100, 50) });
  fireEvent.touchStart(el, { touches: at(100, 50), changedTouches: at(100, 50) });
  fireEvent.touchCancel(el, { touches: [], changedTouches: at(100, 50) });
  const two = [...at(100, 50), { identifier: 1, clientX: 200, clientY: 50 }];
  // Two fingers tapping, then two fingers dragging (a pinch): neither is a tap, a wheel or a pan.
  for (const move of [false, true]) {
    fireEvent.touchStart(el, { touches: at(100, 50), changedTouches: at(100, 50) });
    fireEvent.touchStart(el, { touches: two, changedTouches: two.slice(1) });
    if (move) fireEvent.touchMove(el, { touches: two, changedTouches: two });
    fireEvent.touchEnd(el, { touches: at(100, 50), changedTouches: two.slice(1) });
    fireEvent.touchEnd(el, { touches: [], changedTouches: at(100, 50) });
    later(1_000);
  }
  later(1_000);
  expect(input()).toEqual([]);
});

test("a viewer's touches send nothing and don't zoom", async () => {
  setup();
  drive();
  await live();
  watch();
  const el = screen.getByRole("group", { name: "Dev's browser" });
  for (const p of [
    [100, 50],
    [100, 50],
    [100, 50],
  ] as const) {
    fireEvent.touchStart(el, { touches: at(...p), changedTouches: at(...p) });
    fireEvent.touchEnd(el, { touches: [], changedTouches: at(...p) });
    later(100);
  }
  fireEvent.touchStart(el, { touches: at(100, 100), changedTouches: at(100, 100) });
  fireEvent.touchMove(el, { touches: at(100, 40), changedTouches: at(100, 40) });
  fireEvent.touchEnd(el, { touches: [], changedTouches: at(100, 40) });
  later(1_000);
  expect(lastWs().sent.filter((m) => m.type === "mouse")).toEqual([]);
});

test("a tap still waiting when the drive ends is never sent", async () => {
  setup();
  drive();
  await live();
  tap(100, 50);
  // Taken back at once (a new drive) before the tap's window ran out: the old tap stays unsent.
  watch();
  drive();
  later();
  expect(input()).toEqual([]);
});

test("the Zoom toggle zooms around the frame's centre, and taps map through it", async () => {
  setup({ touch: true });
  drive();
  await live();
  expect(zoomToggle()).toHaveAttribute("aria-pressed", "false");
  // Pressing it never takes focus (the phone keyboard stays up).
  expect(fireEvent.mouseDown(zoomToggle())).toBe(false);
  fireEvent.click(zoomToggle());
  expect(zoomToggle()).toHaveAttribute("aria-pressed", "true");
  // 2.5x around the box centre (320, 200): translate (-480, -300), so the box's corner is the image's
  // (480, 300)/2.5 = (192, 120), frame (384, 240).
  tap(0, 0);
  later();
  expect(input()).toEqual(click(384, 240));
  fireEvent.click(zoomToggle());
  expect(zoomToggle()).toHaveAttribute("aria-pressed", "false");
  tap(0, 0);
  later();
  expect(input().slice(2)).toEqual(click(0, 0));
  // A double-tap zoom shows on the toggle too: one zoom, shared.
  tap(100, 50);
  later(100);
  tap(100, 50);
  later();
  expect(zoomToggle()).toHaveAttribute("aria-pressed", "true");
});

test("the Zoom and Keyboard toggles are in the strip only while driving on a touch screen", async () => {
  const toggles = () =>
    ["Zoom", "Keyboard"].filter((name) => within(strip()).queryByRole("button", { name }));
  setup({ touch: true });
  watch();
  expect(toggles()).toEqual([]);
  control({ phase: "pausing", driver: { ...me, since: ago(1_000) }, you: "driver" });
  expect(toggles()).toEqual([]);
  control({
    phase: "driving",
    driver: { ref: "ada", name: "Ada", since: ago(1_000) },
    you: "viewer",
  });
  expect(toggles()).toEqual([]);
  serve({ type: "browser", state: "awake" });
  drive();
  expect(toggles()).toEqual(["Zoom", "Keyboard"]);
});

test.each(["sleeping", "unreachable", "starting"])(
  "with the browser %s a phone driver has no Zoom or Keyboard, and the keyboard goes down",
  (state) => {
    const toggles = () =>
      ["Zoom", "Keyboard"].filter((name) => within(strip()).queryByRole("button", { name }));
    setup({ touch: true });
    serve({ type: "browser", state: "awake" });
    drive();
    const field = screen.getByLabelText("Type in Dev's browser");
    act(() => field.focus());
    expect(field).toHaveFocus();
    serve({ type: "browser", state });
    expect(toggles()).toEqual([]);
    expect(field).not.toHaveFocus();
    // Hand back stays the primary action; while the browser starts it is the starting strip's Cancel.
    const primary = state === "starting" ? "Cancel" : "Hand back";
    expect(within(strip()).getByRole("button", { name: primary })).toBeInTheDocument();
    serve({ type: "browser", state: "awake" });
    expect(toggles()).toEqual(["Zoom", "Keyboard"]);
  },
);

test("a desktop's driving strip has no Zoom or Keyboard toggle", () => {
  setup();
  drive();
  expect(within(strip()).getByRole("button", { name: "Hand back" })).toBeInTheDocument();
  expect(within(strip()).queryByRole("button", { name: "Zoom" })).toBeNull();
  expect(within(strip()).queryByRole("button", { name: "Keyboard" })).toBeNull();
});

test("a drag's wheel is summed per animation frame and the rest goes when the finger lifts", async () => {
  setup();
  drive();
  await live();
  const frames: FrameRequestCallback[] = [];
  vi.stubGlobal("requestAnimationFrame", (cb: FrameRequestCallback) => frames.push(cb));
  const el = box();
  fireEvent.touchStart(el, { touches: at(100, 100), changedTouches: at(100, 100) });
  for (const y of [90, 80, 60])
    fireEvent.touchMove(el, { touches: at(100, y), changedTouches: at(100, y) });
  expect(input()).toEqual([]);
  expect(frames).toHaveLength(1);
  act(() => frames.shift()?.(0));
  expect(input()).toEqual([
    { type: "mouse", event: "wheel", x: 200, y: 200, deltaX: 0, deltaY: 80 },
  ]);
  fireEvent.touchMove(el, { touches: at(100, 50), changedTouches: at(100, 50) });
  fireEvent.touchMove(el, { touches: at(100, 40), changedTouches: at(100, 40) });
  fireEvent.touchEnd(el, { touches: [], changedTouches: at(100, 40) });
  expect(input().slice(1)).toEqual([
    { type: "mouse", event: "wheel", x: 200, y: 200, deltaX: 0, deltaY: 40 },
  ]);
  // The frame it had asked for sends nothing more.
  for (const f of frames.splice(0)) act(() => f(0));
  later();
  expect(input()).toHaveLength(2);
});

test("a zoom doesn't outlive the drive: driving again starts at fit", async () => {
  setup();
  drive();
  await live();
  tap(0, 0);
  later(100);
  tap(0, 0);
  later();
  watch();
  drive();
  tap(100, 50);
  later();
  expect(input()).toEqual(click(200, 100));
});

test("a resized frame keeps its zoom inside the image", async () => {
  const resized: (() => void)[] = [];
  vi.stubGlobal(
    "ResizeObserver",
    class {
      constructor(cb: () => void) {
        resized.push(cb);
      }
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  setup();
  drive();
  await live();
  // Zoomed at the bottom-right corner: translate (-960, -600).
  tap(640, 400);
  later(100);
  tap(640, 400);
  later();
  // The box shrinks to 320x200 (fit 0.25): the zoomed image is 800x500, so the view is pulled back to
  // (-480, -300) and (160, 100) is the image's (640, 400)/2.5, frame (1024, 640).
  vi.restoreAllMocks();
  boxRect(320, 200);
  act(() => {
    for (const cb of resized) cb();
  });
  tap(160, 100);
  later();
  expect(input()).toEqual(click(1024, 640));
});
