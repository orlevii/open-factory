import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { TooltipProvider } from "@/components/ui/tooltip";
import { type Session, sessionQueryOptions } from "@/lib/session";
import { fakeMatchMedia } from "@/test/fake-match-media";
import { Viewport } from "./index";
import { frameMessage, lastWs, minted, stubViewportGlobals } from "./testing/fake-ws";
import {
  ANDROID_UA,
  fakeVirtualKeyboard,
  fakeVisualViewport,
  IPHONE_UA,
  userAgent,
} from "./testing/phone";

const agent = { ref: "agent-1", name: "Dev" };
const me = { ref: "me", name: "Or Levi" };
const ago = (ms: number) => new Date(Date.now() - ms).toISOString();

/** The strip and the frame; `touch` makes the pointer coarse (a phone). */
async function setup({ touch = false } = {}) {
  fakeMatchMedia.install(false, { coarse: touch });
  const qc = new QueryClient();
  const session: Session = {
    user: {
      id: "u1",
      name: me.name,
      handle: "or",
      email: "or@example.com",
      ref: me.ref,
      onboarding: "done",
      chiefOfStaff: null,
    },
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
  await minted();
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
  await setup();
  drive();
  await live();
  // The tap's default is prevented, so no emulated mouse click follows it (and keeps the keyboard up).
  expect(tap(100, 50)).toBe(false);
  later();
  expect(input()).toEqual(click(200, 100));
});

test("double-tap zooms to 2.5x and a tap then maps through the zoom", async () => {
  await setup();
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
  await setup();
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
  await setup();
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
  await setup();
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
  await setup();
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
  await setup();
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
  await setup({ touch: true });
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
  await setup({ touch: true });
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
  async (state) => {
    const toggles = () =>
      ["Zoom", "Keyboard"].filter((name) => within(strip()).queryByRole("button", { name }));
    await setup({ touch: true });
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

test("a desktop's driving strip has no Zoom or Keyboard toggle", async () => {
  await setup();
  drive();
  expect(within(strip()).getByRole("button", { name: "Hand back" })).toBeInTheDocument();
  expect(within(strip()).queryByRole("button", { name: "Zoom" })).toBeNull();
  expect(within(strip()).queryByRole("button", { name: "Keyboard" })).toBeNull();
});

test("a drag's wheel is summed per animation frame and the rest goes when the finger lifts", async () => {
  await setup();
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
  await setup();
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
  await setup();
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

const field = () => screen.getByLabelText("Type in Dev's browser") as HTMLInputElement;
const hits = () => lastWs().sent.filter((m) => m.type === "hit");
const touchStart = (x: number, y: number) =>
  fireEvent.touchStart(box(), { touches: at(x, y), changedTouches: at(x, y) });
const touchEnd = (x: number, y: number) =>
  fireEvent.touchEnd(box(), { touches: [], changedTouches: at(x, y) });

test("Android: inputmode stays none until focus{editable:true}, then text and virtualKeyboard.show()", async () => {
  userAgent(ANDROID_UA);
  const { vk, remove } = fakeVirtualKeyboard();
  try {
    await setup({ touch: true });
    drive();
    await live();
    tap(100, 50);
    // The tap keeps the field focused, with no keyboard, and asks the page nothing first.
    expect(field()).toHaveFocus();
    expect(field()).toHaveAttribute("inputmode", "none");
    expect(hits()).toEqual([]);
    later();
    expect(input()).toEqual(click(200, 100));
    expect(vk.show).not.toHaveBeenCalled();
    serve({ type: "focus", editable: true, rect: { x: 180, y: 90, width: 200, height: 30 } });
    expect(field()).toHaveAttribute("inputmode", "text");
    expect(vk.show).toHaveBeenCalledTimes(1);
  } finally {
    remove();
  }
});

test("Android: focus{editable:false} goes back to none and hide()", async () => {
  userAgent(ANDROID_UA);
  const { vk, remove } = fakeVirtualKeyboard();
  try {
    await setup({ touch: true });
    drive();
    await live();
    tap(100, 50);
    later();
    serve({ type: "focus", editable: true });
    expect(field()).toHaveAttribute("inputmode", "text");
    vk.hide.mockClear();
    tap(300, 300);
    later();
    serve({ type: "focus", editable: false });
    expect(field()).toHaveAttribute("inputmode", "none");
    expect(vk.hide).toHaveBeenCalledTimes(1);
    // The field keeps its focus: the next tap on a text field needs no new gesture.
    expect(field()).toHaveFocus();
  } finally {
    remove();
  }
});

test("iOS: touchstart sends hit; touchend after hit{editable:true} focuses the field before sending the tap", async () => {
  userAgent(IPHONE_UA);
  await setup({ touch: true });
  drive();
  await live();
  touchStart(100, 50);
  expect(hits()).toEqual([{ type: "hit", x: 200, y: 100 }]);
  serve({ type: "hit", editable: true });
  expect(field()).not.toHaveFocus();
  touchEnd(100, 50);
  expect(field()).toHaveFocus();
  expect(input()).toEqual([]);
  later();
  expect(input()).toEqual(click(200, 100));
  // The page agrees: the field stays focused.
  serve({ type: "focus", editable: true });
  expect(field()).toHaveFocus();
});

test("iOS: after hit{editable:false} it doesn't focus", async () => {
  userAgent(IPHONE_UA);
  await setup({ touch: true });
  drive();
  await live();
  touchStart(100, 50);
  serve({ type: "hit", editable: false });
  touchEnd(100, 50);
  expect(field()).not.toHaveFocus();
  later();
  expect(input()).toEqual(click(200, 100));
});

test("iOS: with no answer by touchend it focuses, and a later focus{editable:false} blurs", async () => {
  userAgent(IPHONE_UA);
  await setup({ touch: true });
  drive();
  await live();
  // A stale answer to an earlier touch is not this one's.
  touchStart(10, 10);
  serve({ type: "hit", editable: false });
  touchEnd(10, 10);
  later();
  touchStart(100, 50);
  touchEnd(100, 50);
  expect(field()).toHaveFocus();
  serve({ type: "hit", editable: false });
  later();
  serve({ type: "focus", editable: false });
  expect(field()).not.toHaveFocus();
});

test("iOS: a late answer to an earlier touch's hit isn't the latest touch's", async () => {
  userAgent(IPHONE_UA);
  await setup({ touch: true });
  drive();
  await live();
  touchStart(10, 10);
  touchEnd(10, 10);
  later();
  act(() => field().blur());
  touchStart(100, 50);
  // The first touch's answer lands after the second asked: it says nothing about this one.
  serve({ type: "hit", editable: false });
  touchEnd(100, 50);
  expect(field()).toHaveFocus();
  expect(hits()).toHaveLength(2);
});

test("iOS: a drag and a touch off the image never focus the field", async () => {
  userAgent(IPHONE_UA);
  await setup({ touch: true });
  drive();
  await live();
  gesture([100, 100], [100, 40]);
  // Below the 640x400 box: off the image, so no hit either.
  touchStart(100, 500);
  touchEnd(100, 500);
  later();
  expect(field()).not.toHaveFocus();
  expect(hits()).toEqual([{ type: "hit", x: 200, y: 200 }]);
});

test("iOS: a double-tap zooms and takes back the focus its first tap gave", async () => {
  userAgent(IPHONE_UA);
  await setup({ touch: true });
  drive();
  await live();
  touchStart(100, 50);
  touchEnd(100, 50);
  expect(field()).toHaveFocus();
  later(100);
  touchStart(100, 50);
  touchEnd(100, 50);
  expect(field()).not.toHaveFocus();
  expect(zoomToggle()).toHaveAttribute("aria-pressed", "true");
  later();
  expect(input()).toEqual([]);
});

const canvas = () => screen.getByRole("img", { name: "Live view of Dev's browser" });
/** A focused field in frame pixels: at fit 0.5, client y is half of `y`. */
const focusAt = (y: number, height: number) =>
  serve({ type: "focus", editable: true, rect: { x: 100, y, width: 400, height } });

/** A touch-screen driver on a live 640x400 frame, with a visual viewport the keyboard can shrink. */
async function phone() {
  const vv = fakeVisualViewport(window.innerHeight);
  await setup({ touch: true });
  drive();
  await live();
  return vv;
}

test("the frame box's getBoundingClientRect is identical with the keyboard up and down", async () => {
  const vv = await phone();
  try {
    const before = { rect: box().getBoundingClientRect(), style: box().getAttribute("style") };
    vv.resize(300);
    focusAt(600, 40);
    expect(box().getBoundingClientRect()).toEqual(before.rect);
    expect(box().getAttribute("style")).toBe(before.style);
    expect(box()).not.toHaveAttribute("data-keyboard-fit");
    vv.resize(window.innerHeight);
    expect(box().getAttribute("style")).toBe(before.style);
  } finally {
    vv.remove();
  }
});

test("a field under the keyboard lifts the image above it, and taps map through the lift", async () => {
  const vv = await phone();
  try {
    // The keyboard's top at 300: the field (client 300 to 320) clears it by 12px after a 32px lift.
    vv.resize(300);
    focusAt(600, 40);
    expect(canvas().style.transform).toBe("translate(0px, -32px) scale(1)");
    // Caused by the page's focus: it moves.
    expect(canvas().style.transition).toBe("transform 200ms var(--ease-in-out)");
    tap(100, 250);
    later();
    expect(input()).toEqual(click(200, 564));
    // The keyboard grows: the lift follows at once (geometry never animates).
    vv.resize(250);
    expect(canvas().style.transform).toBe("translate(0px, -82px) scale(1)");
    expect(canvas().style.transition).toBe("");
    // The keyboard goes down: so does the lift.
    vv.resize(window.innerHeight);
    expect(canvas().style.transform).toBe("");
  } finally {
    vv.remove();
  }
});

test("liftY returns to 0 on focus{editable:false}", async () => {
  const vv = await phone();
  try {
    vv.resize(300);
    focusAt(600, 40);
    expect(canvas().style.transform).not.toBe("");
    serve({ type: "focus", editable: false });
    expect(canvas().style.transform).toBe("");
    expect(canvas().style.transition).toBe("transform 200ms var(--ease-in-out)");
  } finally {
    vv.remove();
  }
});

test("the lift composes after the zoom and follows a pan", async () => {
  const vv = await phone();
  try {
    vv.resize(300);
    // Zoomed 2.5x at the top-left: the field at frame y 200 (box 100) is client 250 to 300.
    tap(0, 0);
    later(100);
    tap(0, 0);
    later();
    focusAt(200, 40);
    expect(canvas().style.transform).toBe("translate(0px, -12px) scale(2.5)");
    // Panned up 20px: the field is 20px higher, so the lift drops to 0.
    gesture([300, 200], [300, 180]);
    expect(canvas().style.transform).toBe("translate(0px, -20px) scale(2.5)");
  } finally {
    vv.remove();
  }
});

test("under prefers-reduced-motion the transform has no transition", async () => {
  const vv = await phone();
  try {
    // Every non-pointer query answers true here, prefers-reduced-motion: reduce among them.
    fakeMatchMedia.install(true, { coarse: true });
    vv.resize(300);
    focusAt(600, 40);
    expect(canvas().style.transform).toBe("translate(0px, -32px) scale(1)");
    expect(canvas().style.transition).toBe("");
    serve({ type: "focus", editable: false });
    expect(canvas().style.transform).toBe("");
    expect(canvas().style.transition).toBe("");
  } finally {
    vv.remove();
  }
});
