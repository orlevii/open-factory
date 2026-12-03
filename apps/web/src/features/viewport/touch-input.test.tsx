import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { TooltipProvider } from "@/components/ui/tooltip";
import { type Session, sessionQueryOptions } from "@/lib/session";
import { Viewport } from "./index";
import { frameMessage, lastWs, stubViewportGlobals } from "./testing/fake-ws";

const agent = { ref: "agent-1", name: "Dev" };
const me = { ref: "me", name: "Or Levi" };
const ago = (ms: number) => new Date(Date.now() - ms).toISOString();

function setup() {
  const qc = new QueryClient();
  const session: Session = {
    user: { id: "u1", name: me.name, handle: "or", email: "or@example.com", ref: me.ref },
  };
  qc.setQueryData(sessionQueryOptions.queryKey, session);
  render(
    <QueryClientProvider client={qc}>
      <TooltipProvider>
        <Viewport.Provider agent={agent} available browserView>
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

/** A live 1280x800 frame in a 640x400 box at the page's top-left: fit is 0.5, no letterbox. */
async function live() {
  await act(async () => lastWs().serve(frameMessage(1)));
  const canvas = await screen.findByRole("img", { name: "Live view of Dev's browser" });
  await vi.waitFor(() => expect((canvas as HTMLCanvasElement).width).toBe(1280));
  const el = screen.getByRole("application", { name: "Dev's browser" });
  vi.spyOn(el, "getBoundingClientRect").mockReturnValue({
    left: 0,
    top: 0,
    width: 640,
    height: 400,
    right: 640,
    bottom: 400,
    x: 0,
    y: 0,
    toJSON: () => ({}),
  });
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

beforeEach(() => stubViewportGlobals());
afterEach(() => {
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
  // Up by 40 then 20 box px: the page scrolls down 1:1 under the finger (fit 0.5), at the grab point.
  expect(gesture([100, 100], [100, 60], [100, 40])).toBe(false);
  later();
  expect(input()).toEqual([
    { type: "mouse", event: "wheel", x: 200, y: 200, deltaX: 0, deltaY: 80 },
    { type: "mouse", event: "wheel", x: 200, y: 200, deltaX: 0, deltaY: 40 },
  ]);
  // Zoomed at the top-left corner (translate 0, 0): a drag pans the local view and sends nothing.
  tap(0, 0);
  later(100);
  tap(0, 0);
  later();
  gesture([300, 200], [250, 180]);
  later();
  expect(input()).toHaveLength(2);
  // Panned by (-50, -20): (300, 200) is the image's (350, 220)/2.5.
  tap(300, 200);
  later();
  expect(input().slice(2)).toEqual(click(280, 176));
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
