import { viewportClientMessageSchema } from "@open-factory/shared";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { TooltipProvider } from "@/components/ui/tooltip";
import { agentDetailQueryOptions } from "@/features/session/api";
import { type Session, sessionQueryOptions } from "@/lib/session";
import { Viewport } from "./index";
import { frameMessage, lastWs, stubViewportGlobals } from "./testing/fake-ws";

const agent = { ref: "agent-1", name: "Dev" };
const me = { ref: "me", name: "Or Levi" };
const ada = { ref: "ada", name: "Ada Lovelace" };
const ago = (ms: number) => new Date(Date.now() - ms).toISOString();
const task = (taskId: string, kind: string, description: string) => ({
  taskId,
  kind,
  description,
  startedAt: ago(60_000),
});

function setup(o: { tasks?: ReturnType<typeof task>[]; parts?: ReactNode } = {}) {
  const qc = new QueryClient();
  const session: Session = {
    user: { id: "u1", name: me.name, handle: "or", email: "or@example.com", ref: me.ref },
  };
  qc.setQueryData(sessionQueryOptions.queryKey, session);
  if (o.tasks)
    qc.setQueryData(agentDetailQueryOptions(agent.ref).queryKey, {
      agent: { ref: agent.ref, background: { tasks: o.tasks, crons: 0 } },
    } as never);
  const view = render(
    <QueryClientProvider client={qc}>
      <TooltipProvider>
        <Viewport.Provider agent={agent} available browserView>
          {o.parts ?? (
            <>
              <Viewport.Strip />
              <Viewport.Frame />
            </>
          )}
        </Viewport.Provider>
      </TooltipProvider>
    </QueryClientProvider>,
  );
  act(() => lastWs().open());
  // The browser is awake: input goes to it.
  act(() => lastWs().serve({ type: "browser", state: "awake" }));
  return { ...view, qc };
}
const serve = (m: unknown) => act(() => lastWs().serve(m));
const control = (o: object) => serve({ type: "control", viewers: { count: 0, names: [] }, ...o });
const drive = () =>
  control({ phase: "driving", driver: { ...me, since: ago(1_000) }, you: "driver" });
const watch = () => control({ phase: "watching", driver: null, you: "viewer" });
/** What the window sent besides acks and take-overs: the input. */
const input = () => lastWs().sent.filter((m) => m.type === "key" || m.type === "mouse");
const sent = () => lastWs().sent.filter((m) => m.type !== "ack");
const frameBox = () => screen.getByRole("application", { name: "Dev's browser" });
const strip = () => screen.getByRole("region", { name: "Browser control" });

beforeEach(() => stubViewportGlobals());
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

test("keys go to the browser only while the frame has focus", () => {
  setup();
  drive();
  const box = frameBox();
  expect(box).toHaveFocus(); // a granted takeover focuses the frame
  const hand = within(strip()).getByRole("button", { name: "Hand back" });
  act(() => hand.focus());
  fireEvent.keyDown(hand, { key: "a", code: "KeyA" });
  fireEvent.keyDown(document.body, { key: "b", code: "KeyB" });
  expect(input()).toEqual([]);
  act(() => box.focus());
  const notPrevented = fireEvent.keyDown(box, { key: "a", code: "KeyA" });
  fireEvent.keyUp(box, { key: "a", code: "KeyA" });
  expect(notPrevented).toBe(false);
  expect(input()).toEqual([
    { type: "key", event: "down", key: "a", code: "KeyA", text: "a" },
    { type: "key", event: "up", key: "a", code: "KeyA" },
  ]);
});

test.each([
  ["Tab", "Tab", {}, 0],
  ["Shift+Tab", "Tab", { shiftKey: true }, 8],
  ["Esc", "Escape", {}, 0],
])("%s goes to the browser, not to the page", (_, key, mods, modifiers) => {
  setup();
  drive();
  const box = frameBox();
  expect(fireEvent.keyDown(box, { key, code: key, ...mods })).toBe(false);
  expect(box).toHaveFocus();
  expect(input()).toEqual([
    { type: "key", event: "down", key, code: key, ...(modifiers ? { modifiers } : {}) },
  ]);
});

test("Enter goes to the browser as a carriage return", () => {
  setup();
  drive();
  expect(fireEvent.keyDown(frameBox(), { key: "Enter", code: "Enter" })).toBe(false);
  expect(input()).toEqual([
    { type: "key", event: "down", key: "Enter", code: "Enter", text: "\r" },
  ]);
});

test("a held modifier goes with the key as the CDP bitmask (Alt 1, Ctrl 2, Meta 4, Shift 8)", () => {
  setup();
  drive();
  fireEvent.keyDown(frameBox(), { key: "A", code: "KeyA", shiftKey: true });
  fireEvent.keyDown(frameBox(), { key: "a", code: "KeyA", ctrlKey: true, altKey: true });
  expect(input()).toEqual([
    { type: "key", event: "down", key: "A", code: "KeyA", text: "A", modifiers: 8 },
    // A chord types nothing: no text.
    { type: "key", event: "down", key: "a", code: "KeyA", modifiers: 3 },
  ]);
});

test.each([
  ["AltGraph", { modifierAltGraph: true }],
  ["Ctrl+Alt without AltGraph (Windows)", {}],
])("an AltGr character types its text without Ctrl and Alt: %s", (_, extra) => {
  setup();
  drive();
  const box = frameBox();
  const altGr = { ctrlKey: true, altKey: true, ...extra };
  fireEvent.keyDown(box, { key: "@", code: "KeyQ", ...altGr });
  fireEvent.keyDown(box, { key: "Ą", code: "KeyA", shiftKey: true, ...altGr });
  fireEvent.keyDown(box, { key: "\\", code: "Minus", ...altGr });
  expect(input()).toEqual([
    { type: "key", event: "down", key: "@", code: "KeyQ", text: "@" },
    { type: "key", event: "down", key: "Ą", code: "KeyA", text: "Ą", modifiers: 8 },
    { type: "key", event: "down", key: "\\", code: "Minus", text: "\\" },
  ]);
});

test("a real Ctrl chord types nothing", () => {
  setup();
  drive();
  fireEvent.keyDown(frameBox(), { key: "a", code: "KeyA", ctrlKey: true });
  fireEvent.keyDown(frameBox(), { key: "1", code: "Digit1", ctrlKey: true, altKey: true });
  expect(input()).toEqual([
    { type: "key", event: "down", key: "a", code: "KeyA", modifiers: 2 },
    { type: "key", event: "down", key: "1", code: "Digit1", modifiers: 3 },
  ]);
});

test.each([
  ["Ctrl+T", { key: "t", code: "KeyT", ctrlKey: true }],
  ["Ctrl+W", { key: "w", code: "KeyW", ctrlKey: true }],
  ["Ctrl+Tab", { key: "Tab", code: "Tab", ctrlKey: true }],
  ["F12", { key: "F12", code: "F12" }],
])("%s acts on Chromium's own UI, so neither its down nor its up goes", (_name, k) => {
  setup();
  drive();
  fireEvent.keyDown(frameBox(), k);
  fireEvent.keyUp(frameBox(), k);
  expect(input()).toEqual([]);
});

test("a key name longer than the wire allows is dropped", () => {
  setup();
  drive();
  expect(fireEvent.keyDown(frameBox(), { key: "x".repeat(33), code: "KeyX" })).toBe(false);
  expect(input()).toEqual([]);
});

test("a key on a control inside the frame (Retry) isn't sent", async () => {
  setup();
  drive();
  // The driver's Retry: the browser can't be reached.
  serve({ type: "browser", state: "unreachable" });
  const retry = within(frameBox()).getByRole("button", { name: "Retry" });
  act(() => retry.focus());
  expect(fireEvent.keyDown(retry, { key: "Enter", code: "Enter" })).toBe(true);
  expect(input()).toEqual([]);
});

test("F6 moves focus to Hand back", () => {
  setup();
  drive();
  expect(fireEvent.keyDown(frameBox(), { key: "F6", code: "F6" })).toBe(false);
  expect(within(strip()).getByRole("button", { name: "Hand back" })).toHaveFocus();
  expect(input()).toEqual([]);
});

test("F6 leaves the frame for the note field while the hand-back note is open", async () => {
  setup();
  drive();
  await userEvent.click(within(strip()).getByRole("button", { name: "Hand back" }));
  const note = within(strip()).getByRole("textbox", { name: "Note for Dev (optional)" });
  act(() => frameBox().focus());
  expect(fireEvent.keyDown(frameBox(), { key: "F6", code: "F6" })).toBe(false);
  expect(note).toHaveFocus();
  expect(input()).toEqual([]);
});

test("the driving frame is a remote browser described by the F6 hint", () => {
  setup();
  drive();
  expect(frameBox()).toHaveAttribute("aria-roledescription", "remote browser");
  expect(frameBox()).toHaveAccessibleDescription("Typing goes to the browser · F6 to leave");
});

test.each([
  ["⌘K", { key: "k", code: "KeyK", metaKey: true }],
  ["Ctrl+K", { key: "k", code: "KeyK", ctrlKey: true }],
])("%s stays with the app: not sent, default not prevented", (_, init) => {
  setup();
  drive();
  const box = frameBox();
  const seen = vi.fn();
  window.addEventListener("keydown", seen);
  expect(fireEvent.keyDown(box, init)).toBe(true);
  window.removeEventListener("keydown", seen);
  expect(seen).toHaveBeenCalledTimes(1);
  expect(input()).toEqual([]);
});

test.each([
  ["Ctrl+V", { key: "v", code: "KeyV", ctrlKey: true }],
  ["⌘V", { key: "v", code: "KeyV", metaKey: true }],
  ["Ctrl+V on a Cyrillic layout", { key: "м", code: "KeyV", ctrlKey: true }],
  ["Shift+Insert", { key: "Insert", code: "Insert", shiftKey: true }],
])("%s is left to the browser's paste: not sent, default not prevented", (_, init) => {
  setup();
  drive();
  expect(fireEvent.keyDown(frameBox(), init)).toBe(true);
  expect(input()).toEqual([]);
});

test("a viewer's keys are never sent, and Tab moves focus as usual", () => {
  setup();
  watch();
  const box = screen.getByRole("group", { name: "Dev's browser" });
  act(() => box.focus());
  expect(fireEvent.keyDown(box, { key: "a", code: "KeyA" })).toBe(true);
  expect(fireEvent.keyDown(box, { key: "Tab", code: "Tab" })).toBe(true);
  // The relay would drop it anyway; the window never sends it.
  expect(input()).toEqual([]);
});

test("another person driving: this window's keys are never sent", () => {
  setup();
  control({ phase: "driving", driver: { ...ada, since: ago(1_000) }, you: "viewer" });
  const box = screen.getByRole("group", { name: "Dev's browser" });
  act(() => box.focus());
  fireEvent.keyDown(box, { key: "a", code: "KeyA" });
  fireEvent.paste(box, { clipboardData: { getData: () => "secret" } });
  expect(input()).toEqual([]);
});

test("IME composition keys never send", () => {
  setup();
  drive();
  fireEvent.keyDown(frameBox(), { key: "Process", code: "KeyA", isComposing: true });
  fireEvent.keyDown(frameBox(), { key: "Process", code: "KeyA", keyCode: 229 });
  expect(input()).toEqual([]);
});

test("pasting P@ss w0rd!#é sends 12 key pairs in order", () => {
  setup();
  drive();
  const box = frameBox();
  const notPrevented = fireEvent.paste(box, {
    clipboardData: { getData: (t: string) => (t === "text" ? "P@ss w0rd!#é" : "") },
  });
  expect(notPrevented).toBe(false);
  const chars = Array.from("P@ss w0rd!#é");
  expect(chars).toHaveLength(12);
  expect(input()).toEqual(
    chars.flatMap((c) => [
      { type: "key", event: "down", key: c, text: c },
      { type: "key", event: "up", key: c },
    ]),
  );
});

test("a paste aimed at the body while the frame has focus is sent (Firefox and Safari target the body)", () => {
  setup();
  drive();
  expect(frameBox()).toHaveFocus();
  const notPrevented = fireEvent.paste(document.body, {
    clipboardData: { getData: () => "482913" },
  });
  expect(notPrevented).toBe(false);
  expect(
    input()
      .filter((m) => m.event === "down")
      .map((m) => m.key)
      .join(""),
  ).toBe("482913");
});

test("a paste into the hand-back note stays in the note", async () => {
  setup();
  drive();
  await userEvent.click(within(strip()).getByRole("button", { name: "Hand back" }));
  const note = within(strip()).getByRole("textbox", { name: "Note for Dev (optional)" });
  act(() => note.focus());
  const notPrevented = fireEvent.paste(note, { clipboardData: { getData: () => "done" } });
  expect(notPrevented).toBe(true);
  expect(input()).toEqual([]);
});

test("a paste while not driving is left alone, even with the frame focused", () => {
  setup();
  watch();
  const box = screen.getByRole("group", { name: "Dev's browser" });
  act(() => box.focus());
  expect(fireEvent.paste(document.body, { clipboardData: { getData: () => "x" } })).toBe(true);
  expect(input()).toEqual([]);
});

test.each([
  ["⌘V", "Meta", "MetaLeft", { metaKey: true }, 4],
  ["Ctrl+V", "Control", "ControlLeft", { ctrlKey: true }, 2],
])(
  "%s lifts its modifier remotely around the pasted text; the remote side still mirrors the keys held",
  (_, key, code, mods, bit) => {
    setup();
    drive();
    const box = frameBox();
    const modDown = { type: "key", event: "down", key, code, modifiers: bit };
    const modUp = { type: "key", event: "up", key, code };
    fireEvent.keyDown(box, { key, code, ...mods });
    expect(fireEvent.keyDown(box, { key: "v", code: "KeyV", ...mods })).toBe(true);
    fireEvent.paste(box, { clipboardData: { getData: () => "48" } });
    expect(input()).toEqual([
      modDown,
      // Lifted for the text: a modifier still down remotely turns each digit into a chord.
      modUp,
      { type: "key", event: "down", key: "4", text: "4" },
      { type: "key", event: "up", key: "4" },
      { type: "key", event: "down", key: "8", text: "8" },
      { type: "key", event: "up", key: "8" },
      // Still held here, so down again there: a chord that follows (⌘A) has its modifier remotely.
      modDown,
    ]);
    fireEvent.keyDown(box, { key: "a", code: "KeyA", ...mods });
    fireEvent.keyUp(box, { key: "v", code: "KeyV", ...mods });
    fireEvent.keyUp(box, { key: "a", code: "KeyA", ...mods });
    fireEvent.keyUp(box, { key, code });
    expect(input().slice(7)).toEqual([
      { type: "key", event: "down", key: "a", code: "KeyA", modifiers: bit },
      { type: "key", event: "up", key: "a", code: "KeyA" },
      modUp,
    ]);
  },
);

test("a paste with a key still held (no chord: the context menu) lifts it around the text", () => {
  setup();
  drive();
  const box = frameBox();
  const shiftDown = { type: "key", event: "down", key: "Shift", code: "ShiftLeft", modifiers: 8 };
  fireEvent.keyDown(box, { key: "Shift", code: "ShiftLeft", shiftKey: true });
  fireEvent.paste(box, { clipboardData: { getData: () => "a" } });
  expect(input()).toEqual([
    shiftDown,
    { type: "key", event: "up", key: "Shift", code: "ShiftLeft" },
    { type: "key", event: "down", key: "a", text: "a" },
    { type: "key", event: "up", key: "a" },
    shiftDown,
  ]);
});

test("blur mid-paste drops the re-press with the rest, and releases what is held", () => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  setup();
  drive();
  const box = frameBox();
  fireEvent.keyDown(box, { key: "Control", code: "ControlLeft", ctrlKey: true });
  fireEvent.paste(box, { clipboardData: { getData: () => letters(1000) } });
  // Control down, its lift, then the first batch of the text.
  expect(input()).toHaveLength(402);
  act(() => within(strip()).getByRole("button", { name: "Hand back" }).focus());
  act(() => vi.runAllTimers());
  // The batch ended on a key up; then Control's release. No Control down was sent again.
  expect(input().slice(402)).toEqual([
    { type: "key", event: "up", key: "Control", code: "ControlLeft" },
  ]);
});

test("⌘K stays with the app; ⌘ stays down remotely only while it is held here", () => {
  setup();
  drive();
  const box = frameBox();
  const metaDown = { type: "key", event: "down", key: "Meta", code: "MetaLeft", modifiers: 4 };
  fireEvent.keyDown(box, { key: "Meta", code: "MetaLeft", metaKey: true });
  expect(fireEvent.keyDown(box, { key: "k", code: "KeyK", metaKey: true })).toBe(true);
  expect(input()).toEqual([metaDown]);
  fireEvent.keyUp(box, { key: "Meta", code: "MetaLeft" });
  expect(input()).toEqual([metaDown, { type: "key", event: "up", key: "Meta", code: "MetaLeft" }]);
});

test("a pasted surrogate pair is one character, a newline is Enter, a tab is Tab", () => {
  setup();
  drive();
  fireEvent.paste(frameBox(), { clipboardData: { getData: () => "😀\na\tb" } });
  expect(input().filter((m) => m.event === "down")).toEqual([
    { type: "key", event: "down", key: "😀", text: "😀" },
    { type: "key", event: "down", key: "Enter", text: "\r" },
    { type: "key", event: "down", key: "a", text: "a" },
    { type: "key", event: "down", key: "Tab" },
    { type: "key", event: "down", key: "b", text: "b" },
  ]);
});

test("a paste longer than any wire limit is split into valid key messages, in order", () => {
  setup();
  drive();
  const long = "x".repeat(40) + "é".repeat(40);
  fireEvent.paste(frameBox(), { clipboardData: { getData: () => long } });
  const sentInput = input();
  expect(sentInput).toHaveLength(160);
  for (const m of sentInput) expect(viewportClientMessageSchema.safeParse(m).success).toBe(true);
  expect(
    sentInput
      .filter((m) => m.event === "down")
      .map((m) => m.key)
      .join(""),
  ).toBe(long);
});

const letters = (n: number) =>
  Array.from({ length: n }, (_, i) => String.fromCharCode(97 + (i % 26))).join("");

test("a paste is cut at 2,000 characters, sent in batches, and the strip says so", () => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  setup();
  drive();
  const text = letters(5000);
  fireEvent.paste(frameBox(), { clipboardData: { getData: () => text } });
  // The first batch goes at once; the rest follow without freezing the tab.
  expect(input()).toHaveLength(400);
  expect(within(strip()).getByRole("status")).toHaveTextContent(
    "Pasted the first 2,000 characters",
  );
  // Every batch has gone, and nothing past the cut.
  act(() => vi.runAllTimers());
  expect(input()).toHaveLength(4000);
  expect(
    input()
      .filter((m) => m.event === "down")
      .map((m) => m.key)
      .join(""),
  ).toBe(text.slice(0, 2000));
});

test("a short paste says nothing in the strip", () => {
  setup();
  drive();
  fireEvent.paste(frameBox(), { clipboardData: { getData: () => letters(2000) } });
  expect(within(strip()).getByRole("status")).toBeEmptyDOMElement();
});

test("a key typed while a paste is still going out follows it", async () => {
  setup();
  drive();
  fireEvent.paste(frameBox(), { clipboardData: { getData: () => letters(1000) } });
  fireEvent.keyDown(frameBox(), { key: "Z", code: "KeyZ", shiftKey: true });
  await vi.waitFor(() => expect(input()).toHaveLength(2001));
  expect(input().at(-1)).toMatchObject({ event: "down", key: "Z" });
});

test("blur mid-paste stops the rest of the paste", () => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  setup();
  drive();
  fireEvent.paste(frameBox(), { clipboardData: { getData: () => letters(1000) } });
  expect(input()).toHaveLength(400);
  act(() => within(strip()).getByRole("button", { name: "Hand back" }).focus());
  act(() => vi.runAllTimers());
  // Nothing more was typed, and nothing was left down.
  expect(input()).toHaveLength(400);
});

test("a drain tick that fires after the driver role ended sends nothing", () => {
  const ticks: (() => void)[] = [];
  const real = globalThis.setTimeout;
  vi.spyOn(globalThis, "setTimeout").mockImplementation(((fn: () => void, ms?: number) => {
    if (ms === 0) {
      ticks.push(fn);
      return 0 as never;
    }
    return real(fn, ms);
  }) as never);
  setup();
  drive();
  fireEvent.paste(frameBox(), { clipboardData: { getData: () => letters(1000) } });
  expect(input()).toHaveLength(400);
  watch();
  // The stale timer (clearTimeout was a no-op on our fake handle) still fires.
  for (const tick of ticks) tick();
  expect(input()).toHaveLength(400);
});

test("a cancel between a batch's down and up sends the matching up while driving", async () => {
  setup();
  drive();
  const canvas = await liveCanvas();
  vi.useFakeTimers();
  const box = frameBox();
  fireEvent.paste(box, { clipboardData: { getData: () => letters(250) } }); // 400 out, 100 pairs queued
  // One lone message shifts the pairs: a mouse press (a held key would be released by the next paste).
  fireEvent.mouseDown(canvas, { clientX: 100, clientY: 50, button: 0, detail: 1 });
  fireEvent.paste(box, { clipboardData: { getData: () => letters(200) } });
  act(() => {
    vi.advanceTimersByTime(0);
  });
  expect(input()).toHaveLength(800);
  const last = input().at(-1);
  expect(last).toMatchObject({ event: "down" });
  act(() => within(strip()).getByRole("button", { name: "Hand back" }).focus());
  expect(input().slice(800)).toEqual([
    { type: "key", event: "up", key: String(last?.key) },
    release,
  ]);
  act(() => {
    vi.advanceTimersByTime(50);
  });
  expect(input()).toHaveLength(802);
});

test("a cancel while not driving sends nothing", () => {
  vi.useFakeTimers();
  setup();
  drive();
  fireEvent.paste(frameBox(), { clipboardData: { getData: () => letters(1000) } });
  watch();
  act(() => {
    vi.advanceTimersByTime(50);
  });
  expect(input()).toHaveLength(400);
});

test("F6 with no Hand back or note field goes to a focusable element outside the frame", () => {
  setup({ parts: <Viewport.Frame /> });
  drive();
  const outside = document.createElement("button");
  document.body.append(outside);
  try {
    expect(fireEvent.keyDown(frameBox(), { key: "F6", code: "F6" })).toBe(false);
    expect(outside).toHaveFocus();
    expect(input()).toEqual([]);
  } finally {
    outside.remove();
  }
});

test("typing writes nothing to the console or to storage", () => {
  const spies = [
    vi.spyOn(console, "log"),
    vi.spyOn(console, "info"),
    vi.spyOn(console, "debug"),
    vi.spyOn(console, "warn"),
    vi.spyOn(console, "error"),
    vi.spyOn(Storage.prototype, "setItem"),
  ];
  setup();
  drive();
  const box = frameBox();
  for (const c of "hunter2") {
    fireEvent.keyDown(box, { key: c, code: `Key${c.toUpperCase()}` });
    fireEvent.keyUp(box, { key: c, code: `Key${c.toUpperCase()}` });
  }
  fireEvent.paste(box, { clipboardData: { getData: () => "P@ss w0rd!#é" } });
  expect(input().length).toBeGreaterThan(0);
  for (const spy of spies) expect(spy).not.toHaveBeenCalled();
});

test("leaving the frame releases the keys still held", () => {
  setup();
  drive();
  const box = frameBox();
  fireEvent.keyDown(box, { key: "Shift", code: "ShiftLeft", shiftKey: true });
  act(() => within(strip()).getByRole("button", { name: "Hand back" }).focus());
  expect(input()).toEqual([
    { type: "key", event: "down", key: "Shift", code: "ShiftLeft", modifiers: 8 },
    { type: "key", event: "up", key: "Shift", code: "ShiftLeft" },
  ]);
});

/** The canvas at 640x400 on screen, drawn from a 1280x800 frame. */
async function liveCanvas() {
  await act(async () => lastWs().serve(frameMessage(1)));
  const canvas = await screen.findByRole("img", { name: "Live view of Dev's browser" });
  await vi.waitFor(() => expect((canvas as HTMLCanvasElement).width).toBe(1280));
  vi.spyOn(canvas, "getBoundingClientRect").mockReturnValue({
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
  return canvas;
}

test("a click is a press and a release at the mapped point, and focuses the frame", async () => {
  setup();
  drive();
  const canvas = await liveCanvas();
  act(() => within(strip()).getByRole("button", { name: "Hand back" }).focus());
  fireEvent.mouseDown(canvas, { clientX: 100, clientY: 50, button: 0, detail: 1 });
  fireEvent.mouseUp(canvas, { clientX: 100, clientY: 50, button: 0, detail: 1 });
  expect(frameBox()).toHaveFocus();
  expect(input()).toEqual([
    { type: "mouse", event: "press", x: 200, y: 100, button: "left", clicks: 1 },
    { type: "mouse", event: "release", x: 200, y: 100, button: "left", clicks: 1 },
  ]);
});

test("a wheel goes to the browser at the mapped point, and the page doesn't scroll", async () => {
  setup();
  drive();
  const canvas = await liveCanvas();
  expect(fireEvent.wheel(canvas, { clientX: 10, clientY: 20, deltaX: 0, deltaY: 120 })).toBe(false);
  expect(input()).toEqual([
    { type: "mouse", event: "wheel", x: 20, y: 40, deltaX: 0, deltaY: 120 },
  ]);
});

test("mouse moves are throttled to animation frames: many in one frame send the latest once", async () => {
  setup();
  drive();
  const canvas = await liveCanvas();
  const frames: FrameRequestCallback[] = [];
  vi.stubGlobal("requestAnimationFrame", (cb: FrameRequestCallback) => frames.push(cb));
  for (let i = 1; i <= 20; i++) fireEvent.mouseMove(canvas, { clientX: i, clientY: i });
  expect(input()).toEqual([]);
  expect(frames).toHaveLength(1);
  act(() => frames.shift()?.(0));
  expect(input()).toEqual([{ type: "mouse", event: "move", x: 40, y: 40 }]);
  fireEvent.mouseMove(canvas, { clientX: 30, clientY: 30 });
  act(() => frames.shift()?.(0));
  expect(input().at(-1)).toEqual({ type: "mouse", event: "move", x: 60, y: 60 });
});

const press = { type: "mouse", event: "press", x: 200, y: 100, button: "left", clicks: 1 };
const release = { ...press, event: "release" };

test("a release outside the image still lets go of the button at the last point", async () => {
  setup();
  drive();
  const canvas = await liveCanvas();
  fireEvent.mouseDown(canvas, { clientX: 100, clientY: 50, button: 0, detail: 1 });
  fireEvent.mouseUp(window, { clientX: 5000, clientY: 5000, button: 0, detail: 1 });
  fireEvent.mouseUp(window, { clientX: 5000, clientY: 5000, button: 0, detail: 1 });
  expect(input()).toEqual([press, release]);
});

test("a press drops a move still waiting for its frame", async () => {
  setup();
  drive();
  const canvas = await liveCanvas();
  const frames: FrameRequestCallback[] = [];
  vi.stubGlobal("requestAnimationFrame", (cb: FrameRequestCallback) => frames.push(cb));
  fireEvent.mouseMove(canvas, { clientX: 10, clientY: 10 });
  fireEvent.mouseDown(canvas, { clientX: 100, clientY: 50, button: 0, detail: 1 });
  act(() => frames.shift()?.(0));
  expect(input()).toEqual([press]);
});

test("the click count is kept between 1 and 10", async () => {
  setup();
  drive();
  const canvas = await liveCanvas();
  fireEvent.mouseDown(canvas, { clientX: 100, clientY: 50, button: 0, detail: 0 });
  fireEvent.mouseUp(canvas, { clientX: 100, clientY: 50, button: 0, detail: 15 });
  expect(input()).toEqual([press, { ...release, clicks: 10 }]);
});

test("the context menu is suppressed only while driving", async () => {
  setup();
  drive();
  const canvas = await liveCanvas();
  expect(fireEvent.contextMenu(canvas)).toBe(false);
  watch();
  expect(fireEvent.contextMenu(canvas)).toBe(true);
});

test("leaving the frame releases a held mouse button", async () => {
  setup();
  drive();
  const canvas = await liveCanvas();
  fireEvent.mouseDown(canvas, { clientX: 100, clientY: 50, button: 0, detail: 1 });
  act(() => within(strip()).getByRole("button", { name: "Hand back" }).focus());
  expect(input()).toEqual([press, release]);
  fireEvent.mouseUp(window, { clientX: 100, clientY: 50, button: 0, detail: 1 });
  expect(input()).toEqual([press, release]);
});

test("a button or key held when the drive ended sends no lone release in the next drive", async () => {
  setup();
  drive();
  const canvas = await liveCanvas();
  fireEvent.mouseDown(canvas, { clientX: 100, clientY: 50, button: 0, detail: 1 });
  fireEvent.keyDown(frameBox(), { key: "a", code: "KeyA" });
  watch();
  drive();
  fireEvent.mouseUp(window, { clientX: 100, clientY: 50, button: 0, detail: 1 });
  fireEvent.keyUp(frameBox(), { key: "a", code: "KeyA" });
  expect(input()).toEqual([
    press,
    { type: "key", event: "down", key: "a", code: "KeyA", text: "a" },
  ]);
});

test("a viewer's mouse is never sent", async () => {
  setup();
  watch();
  const canvas = await liveCanvas();
  fireEvent.mouseDown(canvas, { clientX: 100, clientY: 50, button: 0, detail: 1 });
  fireEvent.mouseMove(canvas, { clientX: 100, clientY: 50 });
  fireEvent.wheel(canvas, { clientX: 10, clientY: 20, deltaY: 120 });
  expect(input()).toEqual([]);
});

// --- Stop and take over (spec §8.4) ---

const LIVE = [task("t1", "shell", "pnpm dev"), task("t2", "agent", "Review the diff")];

test("the confirm lists the tasks and Stop N tasks and take over sends take_over with stopBackground", async () => {
  setup({ tasks: LIVE });
  watch();
  await userEvent.click(within(strip()).getByRole("button", { name: "Take over" }));
  // The live summary lists background work: the confirm opens directly, nothing is sent yet.
  expect(sent()).toEqual([]);
  const dialog = screen.getByRole("alertdialog", { name: "Stop Dev's background work?" });
  expect(dialog).toHaveTextContent("These stop and can't be restarted:");
  expect(within(dialog).getByText("pnpm dev")).toBeInTheDocument();
  expect(within(dialog).getByText("Review the diff")).toBeInTheDocument();
  expect(dialog).toHaveTextContent("Dev is told you stopped them to take over its browser.");
  expect(dialog).toHaveTextContent(
    "If its browser was started by one of these, the browser stops too.",
  );
  await userEvent.click(within(dialog).getByRole("button", { name: "Stop 2 tasks and take over" }));
  expect(sent()).toEqual([{ type: "take_over", stopBackground: true, device: expect.any(String) }]);
  await vi.waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
});

test("without live background work Take over sends a plain take_over", async () => {
  setup({ tasks: [] });
  watch();
  await userEvent.click(within(strip()).getByRole("button", { name: "Take over" }));
  expect(screen.queryByRole("alertdialog")).toBeNull();
  expect(sent()).toEqual([{ type: "take_over", device: expect.any(String) }]);
});

test("a background_work refusal opens the confirm with the server's tasks, and Cancel dismisses it", async () => {
  setup();
  watch();
  await userEvent.click(within(strip()).getByRole("button", { name: "Take over" }));
  serve({
    type: "refused",
    code: "background_work",
    background: [{ taskId: "t9", kind: "monitor", description: "Watch the deploy" }],
  });
  const dialog = await screen.findByRole("alertdialog", { name: "Stop Dev's background work?" });
  expect(within(dialog).getByText("Watch the deploy")).toBeInTheDocument();
  await userEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
  await vi.waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
  // Dismissed: the refusal doesn't come back on the next render, and nothing more was sent.
  watch();
  expect(screen.queryByRole("alertdialog")).toBeNull();
  expect(sent()).toEqual([{ type: "take_over", device: expect.any(String) }]);
});

test("a refusal's confirm says Stop 1 task for one task and sends stopBackground", async () => {
  setup();
  watch();
  serve({
    type: "refused",
    code: "background_work",
    background: [{ taskId: "t9", kind: "monitor", description: "Watch the deploy" }],
  });
  const dialog = await screen.findByRole("alertdialog");
  await userEvent.click(within(dialog).getByRole("button", { name: "Stop 1 task and take over" }));
  expect(sent()).toEqual([{ type: "take_over", stopBackground: true, device: expect.any(String) }]);
});

test("a background_work refusal that arrives while Take over is held opens no confirm", async () => {
  setup();
  watch();
  serve({ type: "browser", state: "unsupported", reason: "root" });
  serve({
    type: "refused",
    code: "background_work",
    background: [{ taskId: "t9", kind: "monitor", description: "Watch the deploy" }],
  });
  expect(screen.queryByRole("alertdialog")).toBeNull();
  // Nor later, once the browser is there: the refusal was never kept.
  serve({ type: "browser", state: "awake" });
  expect(screen.queryByRole("alertdialog")).toBeNull();
});

test("the Stop confirm's action is inert once Take over is held", async () => {
  setup({ tasks: LIVE });
  watch();
  await userEvent.click(within(strip()).getByRole("button", { name: "Take over" }));
  const dialog = screen.getByRole("alertdialog");
  serve({ type: "browser", state: "unsupported", reason: "root" });
  await userEvent.click(
    within(dialog).getByRole("button", { name: /^Stop \d tasks? and take over$/ }),
  );
  expect(sent()).toEqual([]);
});

test("a refusal naming no task with no live task doesn't open a Stop 0 tasks confirm", async () => {
  setup({ tasks: [] });
  watch();
  await userEvent.click(within(strip()).getByRole("button", { name: "Take over" }));
  serve({ type: "refused", code: "background_work", background: [] });
  expect(screen.queryByRole("alertdialog")).toBeNull();
  expect(sent()).toEqual([{ type: "take_over", device: expect.any(String) }]);
});

test("the confirm closes when the tasks finish while it is open", async () => {
  const { qc } = setup({ tasks: LIVE });
  watch();
  await userEvent.click(within(strip()).getByRole("button", { name: "Take over" }));
  expect(screen.getByRole("alertdialog")).toBeInTheDocument();
  const liveTasks = (tasks: ReturnType<typeof task>[]) =>
    act(() =>
      qc.setQueryData(agentDetailQueryOptions(agent.ref).queryKey, {
        agent: { ref: agent.ref, background: { tasks, crons: 0 } },
      } as never),
    );
  liveTasks([]);
  await vi.waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
  expect(sent()).toEqual([]);
  // Closed for good: new tasks later don't bring it back on their own.
  liveTasks(LIVE);
  await act(() => new Promise((r) => setTimeout(r, 50)));
  expect(screen.queryByRole("alertdialog")).toBeNull();
  liveTasks([]);
  await userEvent.click(within(strip()).getByRole("button", { name: "Take over" }));
  expect(sent()).toEqual([{ type: "take_over", device: expect.any(String) }]);
});
