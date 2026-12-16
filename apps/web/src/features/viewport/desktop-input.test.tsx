import { viewportClientMessageSchema } from "@brownie/shared";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { TooltipProvider } from "@/components/ui/tooltip";
import { agentDetailQueryOptions } from "@/features/session/api";
import { type Session, sessionQueryOptions } from "@/lib/session";
import { createInputQueue } from "./desktop-input";
import { Viewport } from "./index";
import { frameMessage, lastWs, minted, stubViewportGlobals } from "./testing/fake-ws";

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

async function setup(o: { tasks?: ReturnType<typeof task>[]; parts?: ReactNode } = {}) {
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
  await minted();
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
/** The paste sink: the focused field that holds the frame's focus while this window drives. */
const sink = () => screen.getByRole("textbox", { name: "Dev's browser" });
const pastes = () => lastWs().sent.filter((m) => m.type === "paste");
/** A native paste of `text` on `el`; false when its default was prevented. */
const paste = (el: Element | Document, text: string) =>
  fireEvent.paste(el, {
    clipboardData: { getData: (t: string) => (t === "text/plain" ? text : "") },
  });

test("keys go to the browser only while the frame has focus", async () => {
  await setup();
  drive();
  expect(sink()).toHaveFocus(); // a granted takeover focuses the frame (its sink)
  const hand = within(strip()).getByRole("button", { name: "Hand back" });
  act(() => hand.focus());
  fireEvent.keyDown(hand, { key: "a", code: "KeyA" });
  fireEvent.keyDown(document.body, { key: "b", code: "KeyB" });
  expect(input()).toEqual([]);
  act(() => frameBox().focus());
  const notPrevented = fireEvent.keyDown(sink(), { key: "a", code: "KeyA" });
  fireEvent.keyUp(sink(), { key: "a", code: "KeyA" });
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
])("%s goes to the browser, not to the page", async (_, key, mods, modifiers) => {
  await setup();
  drive();
  expect(fireEvent.keyDown(sink(), { key, code: key, ...mods })).toBe(false);
  expect(sink()).toHaveFocus();
  expect(input()).toEqual([
    { type: "key", event: "down", key, code: key, ...(modifiers ? { modifiers } : {}) },
  ]);
});

test("Enter goes to the browser as a carriage return", async () => {
  await setup();
  drive();
  expect(fireEvent.keyDown(sink(), { key: "Enter", code: "Enter" })).toBe(false);
  expect(input()).toEqual([
    { type: "key", event: "down", key: "Enter", code: "Enter", text: "\r" },
  ]);
});

test("a held modifier goes with the key as the CDP bitmask (Alt 1, Ctrl 2, Meta 4, Shift 8)", async () => {
  await setup();
  drive();
  fireEvent.keyDown(sink(), { key: "A", code: "KeyA", shiftKey: true });
  fireEvent.keyDown(sink(), { key: "a", code: "KeyA", ctrlKey: true, altKey: true });
  expect(input()).toEqual([
    { type: "key", event: "down", key: "A", code: "KeyA", text: "A", modifiers: 8 },
    // A chord types nothing: no text.
    { type: "key", event: "down", key: "a", code: "KeyA", modifiers: 3 },
  ]);
});

test.each([
  ["AltGraph", { modifierAltGraph: true }],
  ["Ctrl+Alt without AltGraph (Windows)", {}],
])("an AltGr character types its text without Ctrl and Alt: %s", async (_, extra) => {
  await setup();
  drive();
  const altGr = { ctrlKey: true, altKey: true, ...extra };
  fireEvent.keyDown(sink(), { key: "@", code: "KeyQ", ...altGr });
  fireEvent.keyDown(sink(), { key: "Ą", code: "KeyA", shiftKey: true, ...altGr });
  fireEvent.keyDown(sink(), { key: "\\", code: "Minus", ...altGr });
  expect(input()).toEqual([
    { type: "key", event: "down", key: "@", code: "KeyQ", text: "@" },
    { type: "key", event: "down", key: "Ą", code: "KeyA", text: "Ą", modifiers: 8 },
    { type: "key", event: "down", key: "\\", code: "Minus", text: "\\" },
  ]);
});

test("a real Ctrl chord types nothing", async () => {
  await setup();
  drive();
  fireEvent.keyDown(sink(), { key: "a", code: "KeyA", ctrlKey: true });
  fireEvent.keyDown(sink(), { key: "1", code: "Digit1", ctrlKey: true, altKey: true });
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
])("%s acts on Chromium's own UI, so neither its down nor its up goes", async (_name, k) => {
  await setup();
  drive();
  fireEvent.keyDown(sink(), k);
  fireEvent.keyUp(sink(), k);
  expect(input()).toEqual([]);
});

test("a key name longer than the wire allows is dropped", async () => {
  await setup();
  drive();
  expect(fireEvent.keyDown(sink(), { key: "x".repeat(33), code: "KeyX" })).toBe(false);
  expect(input()).toEqual([]);
});

test("a key on a control inside the frame (Retry) isn't sent", async () => {
  await setup();
  drive();
  // The driver's Retry: the browser can't be reached.
  serve({ type: "browser", state: "unreachable" });
  const retry = within(frameBox()).getByRole("button", { name: "Retry" });
  act(() => retry.focus());
  expect(fireEvent.keyDown(retry, { key: "Enter", code: "Enter" })).toBe(true);
  expect(input()).toEqual([]);
});

test("F6 moves focus to Hand back", async () => {
  await setup();
  drive();
  expect(fireEvent.keyDown(sink(), { key: "F6", code: "F6" })).toBe(false);
  expect(within(strip()).getByRole("button", { name: "Hand back" })).toHaveFocus();
  expect(input()).toEqual([]);
});

test("F6 leaves the frame for the note field while the hand-back note is open", async () => {
  await setup();
  drive();
  await userEvent.click(within(strip()).getByRole("button", { name: "Hand back" }));
  const note = within(strip()).getByRole("textbox", { name: "Note for Dev (optional)" });
  act(() => frameBox().focus());
  expect(fireEvent.keyDown(sink(), { key: "F6", code: "F6" })).toBe(false);
  expect(note).toHaveFocus();
  expect(input()).toEqual([]);
});

test("the driving frame is a remote browser described by the F6 hint", async () => {
  await setup();
  drive();
  expect(frameBox()).toHaveAttribute("aria-roledescription", "remote browser");
  expect(frameBox()).toHaveAccessibleDescription("Typing goes to the browser · F6 to leave");
});

// --- the paste sink (browser spec §8.5) ---

test("while driving with a fine pointer, focusing the frame focuses a textarea named for the browser, never aria-hidden", async () => {
  await setup();
  drive();
  const hand = within(strip()).getByRole("button", { name: "Hand back" });
  act(() => hand.focus());
  act(() => frameBox().focus());
  const field = sink();
  expect(field.tagName).toBe("TEXTAREA");
  expect(field).toHaveFocus();
  expect(frameBox()).toContainElement(field);
  expect(field).toHaveAttribute("aria-roledescription", "remote browser");
  expect(field).toHaveAccessibleDescription("Typing goes to the browser · F6 to leave");
  expect(field).not.toHaveAttribute("aria-hidden");
  expect(field.closest("[aria-hidden]")).toBeNull();
  expect(field).toHaveAttribute("tabindex", "-1");
  expect(field).toHaveAttribute("autocomplete", "off");
  expect(field).toHaveAttribute("autocorrect", "off");
  expect(field).toHaveAttribute("spellcheck", "false");
});

test("a viewer's frame has no sink", async () => {
  await setup();
  watch();
  expect(screen.queryByRole("textbox", { name: "Dev's browser" })).toBeNull();
});

test("the ring class applies while the sink has focus (focus-within)", async () => {
  await setup();
  drive();
  expect(sink()).toHaveFocus();
  expect(frameBox().className).toContain("focus-within:outline-solid");
  expect(frameBox().className).toContain("focus-within:outline-ring");
  watch();
  expect(screen.getByRole("group", { name: "Dev's browser" }).className).not.toContain(
    "focus-within:outline",
  );
});

test("a paste event sends one paste{text} and clears the field", async () => {
  await setup();
  drive();
  const field = sink() as HTMLTextAreaElement;
  field.value = "stale";
  expect(paste(field, "P@ss w0rd!#é\nline two")).toBe(false);
  expect(pastes()).toEqual([{ type: "paste", text: "P@ss w0rd!#é\nline two" }]);
  expect(field.value).toBe("");
  // No key pairs: the server inserts the text.
  expect(input()).toEqual([]);
  expect(within(strip()).getByRole("status")).toBeEmptyDOMElement();
});

test("a paste over 10 000 sends the first 10 000 and shows 'Pasted the first 10,000 characters'", async () => {
  await setup();
  drive();
  const text = "😀".repeat(10_001);
  paste(sink(), text);
  expect(pastes()).toHaveLength(1);
  const sentText = String(pastes()[0]?.text);
  // Cut at the wire's limit, never inside a surrogate pair.
  expect(sentText.length).toBeLessThanOrEqual(10_000);
  expect(sentText).toBe("😀".repeat(5_000));
  for (const m of pastes()) expect(viewportClientMessageSchema.safeParse(m).success).toBe(true);
  expect(within(strip()).getByRole("status")).toHaveTextContent(
    "Pasted the first 10,000 characters",
  );
});

test("Ctrl+V, ⌘V and Shift+Insert reach the sink's paste: no key goes, the default isn't prevented", async () => {
  await setup();
  drive();
  for (const init of [
    { key: "v", code: "KeyV", ctrlKey: true },
    { key: "v", code: "KeyV", metaKey: true },
    { key: "м", code: "KeyV", ctrlKey: true },
    { key: "Insert", code: "Insert", shiftKey: true },
  ])
    expect(fireEvent.keyDown(sink(), init)).toBe(true);
  expect(input()).toEqual([]);
});

test("a paste with ⌘ held sends the text alone: no lift or re-press of the held keys", async () => {
  await setup();
  drive();
  fireEvent.keyDown(sink(), { key: "Meta", code: "MetaLeft", metaKey: true });
  fireEvent.keyDown(sink(), { key: "v", code: "KeyV", metaKey: true });
  paste(sink(), "48");
  expect(input()).toEqual([
    { type: "key", event: "down", key: "Meta", code: "MetaLeft", modifiers: 4 },
  ]);
  expect(pastes()).toEqual([{ type: "paste", text: "48" }]);
});

test("a paste aimed at the body is not the frame's (no document-level listener)", async () => {
  await setup();
  drive();
  expect(paste(document.body, "482913")).toBe(true);
  expect(pastes()).toEqual([]);
});

test("Safari's beforepaste on the sink is cancelled", async () => {
  await setup();
  drive();
  const e = new Event("beforepaste", { bubbles: true, cancelable: true });
  sink().dispatchEvent(e);
  expect(e.defaultPrevented).toBe(true);
});

test("keys typed into the sink still go out as key messages, and nothing is typed into the textarea's value", async () => {
  await setup();
  drive();
  const field = sink() as HTMLTextAreaElement;
  await userEvent.keyboard("ab");
  expect(field.value).toBe("");
  expect(input()).toEqual([
    { type: "key", event: "down", key: "a", code: "KeyA", text: "a" },
    { type: "key", event: "up", key: "a", code: "KeyA" },
    { type: "key", event: "down", key: "b", code: "KeyB", text: "b" },
    { type: "key", event: "up", key: "b", code: "KeyB" },
  ]);
  // Text an IME leaves in it is wiped, never kept.
  field.value = "か";
  fireEvent.input(field);
  expect(field.value).toBe("");
});

test.each([
  ["⌘K", { key: "k", code: "KeyK", metaKey: true }],
  ["Ctrl+K", { key: "k", code: "KeyK", ctrlKey: true }],
])("%s stays with the app: not sent, default not prevented", async (_, init) => {
  await setup();
  drive();
  const seen = vi.fn();
  window.addEventListener("keydown", seen);
  expect(fireEvent.keyDown(sink(), init)).toBe(true);
  window.removeEventListener("keydown", seen);
  expect(seen).toHaveBeenCalledTimes(1);
  expect(input()).toEqual([]);
});

test("a viewer's keys are never sent, and Tab moves focus as usual", async () => {
  await setup();
  watch();
  const box = screen.getByRole("group", { name: "Dev's browser" });
  act(() => box.focus());
  expect(fireEvent.keyDown(box, { key: "a", code: "KeyA" })).toBe(true);
  expect(fireEvent.keyDown(box, { key: "Tab", code: "Tab" })).toBe(true);
  // The relay would drop it anyway; the window never sends it.
  expect(input()).toEqual([]);
});

test("another person driving: this window's keys and pastes are never sent", async () => {
  await setup();
  control({ phase: "driving", driver: { ...ada, since: ago(1_000) }, you: "viewer" });
  const box = screen.getByRole("group", { name: "Dev's browser" });
  act(() => box.focus());
  fireEvent.keyDown(box, { key: "a", code: "KeyA" });
  paste(box, "secret");
  expect(input()).toEqual([]);
  expect(pastes()).toEqual([]);
});

test("IME composition keys never send", async () => {
  await setup();
  drive();
  fireEvent.keyDown(sink(), { key: "Process", code: "KeyA", isComposing: true });
  fireEvent.keyDown(sink(), { key: "Process", code: "KeyA", keyCode: 229 });
  expect(input()).toEqual([]);
});

test("a paste into the hand-back note stays in the note", async () => {
  await setup();
  drive();
  await userEvent.click(within(strip()).getByRole("button", { name: "Hand back" }));
  const note = within(strip()).getByRole("textbox", { name: "Note for Dev (optional)" });
  act(() => note.focus());
  expect(paste(note, "done")).toBe(true);
  expect(pastes()).toEqual([]);
});

test("⌘K stays with the app; ⌘ stays down remotely only while it is held here", async () => {
  await setup();
  drive();
  const metaDown = { type: "key", event: "down", key: "Meta", code: "MetaLeft", modifiers: 4 };
  fireEvent.keyDown(sink(), { key: "Meta", code: "MetaLeft", metaKey: true });
  expect(fireEvent.keyDown(sink(), { key: "k", code: "KeyK", metaKey: true })).toBe(true);
  expect(input()).toEqual([metaDown]);
  fireEvent.keyUp(sink(), { key: "Meta", code: "MetaLeft" });
  expect(input()).toEqual([metaDown, { type: "key", event: "up", key: "Meta", code: "MetaLeft" }]);
});

test("F6 with no Hand back or note field goes to a focusable element outside the frame", async () => {
  await setup({ parts: <Viewport.Frame /> });
  drive();
  const outside = document.createElement("button");
  document.body.append(outside);
  try {
    expect(fireEvent.keyDown(sink(), { key: "F6", code: "F6" })).toBe(false);
    expect(outside).toHaveFocus();
    expect(input()).toEqual([]);
  } finally {
    outside.remove();
  }
});

test("typing and pasting write nothing to the console or to storage", async () => {
  const spies = [
    vi.spyOn(console, "log"),
    vi.spyOn(console, "info"),
    vi.spyOn(console, "debug"),
    vi.spyOn(console, "warn"),
    vi.spyOn(console, "error"),
    vi.spyOn(Storage.prototype, "setItem"),
  ];
  await setup();
  drive();
  for (const c of "hunter2") {
    fireEvent.keyDown(sink(), { key: c, code: `Key${c.toUpperCase()}` });
    fireEvent.keyUp(sink(), { key: c, code: `Key${c.toUpperCase()}` });
  }
  paste(sink(), "P@ss w0rd!#é");
  expect(input().length).toBeGreaterThan(0);
  expect(pastes()).toHaveLength(1);
  for (const spy of spies) expect(spy).not.toHaveBeenCalled();
});

test("leaving the frame releases the keys still held", async () => {
  await setup();
  drive();
  fireEvent.keyDown(sink(), { key: "Shift", code: "ShiftLeft", shiftKey: true });
  act(() => within(strip()).getByRole("button", { name: "Hand back" }).focus());
  expect(input()).toEqual([
    { type: "key", event: "down", key: "Shift", code: "ShiftLeft", modifiers: 8 },
    { type: "key", event: "up", key: "Shift", code: "ShiftLeft" },
  ]);
});

test("focus moving between the box and its sink releases nothing", async () => {
  await setup();
  drive();
  fireEvent.keyDown(sink(), { key: "Shift", code: "ShiftLeft", shiftKey: true });
  act(() => frameBox().focus());
  expect(sink()).toHaveFocus();
  expect(input()).toEqual([
    { type: "key", event: "down", key: "Shift", code: "ShiftLeft", modifiers: 8 },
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
  await setup();
  drive();
  const canvas = await liveCanvas();
  act(() => within(strip()).getByRole("button", { name: "Hand back" }).focus());
  fireEvent.mouseDown(canvas, { clientX: 100, clientY: 50, button: 0, detail: 1 });
  fireEvent.mouseUp(canvas, { clientX: 100, clientY: 50, button: 0, detail: 1 });
  expect(sink()).toHaveFocus();
  expect(input()).toEqual([
    { type: "mouse", event: "press", x: 200, y: 100, button: "left", clicks: 1 },
    { type: "mouse", event: "release", x: 200, y: 100, button: "left", clicks: 1 },
  ]);
});

test("a wheel goes to the browser at the mapped point, and the page doesn't scroll", async () => {
  await setup();
  drive();
  const canvas = await liveCanvas();
  expect(fireEvent.wheel(canvas, { clientX: 10, clientY: 20, deltaX: 0, deltaY: 120 })).toBe(false);
  expect(input()).toEqual([
    { type: "mouse", event: "wheel", x: 20, y: 40, deltaX: 0, deltaY: 120 },
  ]);
});

test("mouse moves are throttled to animation frames: many in one frame send the latest once", async () => {
  await setup();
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
  await setup();
  drive();
  const canvas = await liveCanvas();
  fireEvent.mouseDown(canvas, { clientX: 100, clientY: 50, button: 0, detail: 1 });
  fireEvent.mouseUp(window, { clientX: 5000, clientY: 5000, button: 0, detail: 1 });
  fireEvent.mouseUp(window, { clientX: 5000, clientY: 5000, button: 0, detail: 1 });
  expect(input()).toEqual([press, release]);
});

test("a press drops a move still waiting for its frame", async () => {
  await setup();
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
  await setup();
  drive();
  const canvas = await liveCanvas();
  fireEvent.mouseDown(canvas, { clientX: 100, clientY: 50, button: 0, detail: 0 });
  fireEvent.mouseUp(canvas, { clientX: 100, clientY: 50, button: 0, detail: 15 });
  expect(input()).toEqual([press, { ...release, clicks: 10 }]);
});

test("the context menu is suppressed only while driving", async () => {
  await setup();
  drive();
  const canvas = await liveCanvas();
  expect(fireEvent.contextMenu(canvas)).toBe(false);
  watch();
  expect(fireEvent.contextMenu(canvas)).toBe(true);
});

test("leaving the frame releases a held mouse button", async () => {
  await setup();
  drive();
  const canvas = await liveCanvas();
  fireEvent.mouseDown(canvas, { clientX: 100, clientY: 50, button: 0, detail: 1 });
  act(() => within(strip()).getByRole("button", { name: "Hand back" }).focus());
  expect(input()).toEqual([press, release]);
  fireEvent.mouseUp(window, { clientX: 100, clientY: 50, button: 0, detail: 1 });
  expect(input()).toEqual([press, release]);
});

test("a button or key held when the drive ended sends no lone release in the next drive", async () => {
  await setup();
  drive();
  const canvas = await liveCanvas();
  fireEvent.mouseDown(canvas, { clientX: 100, clientY: 50, button: 0, detail: 1 });
  fireEvent.keyDown(sink(), { key: "a", code: "KeyA" });
  watch();
  drive();
  fireEvent.mouseUp(window, { clientX: 100, clientY: 50, button: 0, detail: 1 });
  fireEvent.keyUp(sink(), { key: "a", code: "KeyA" });
  expect(input()).toEqual([
    press,
    { type: "key", event: "down", key: "a", code: "KeyA", text: "a" },
  ]);
});

test("a viewer's mouse is never sent", async () => {
  await setup();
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
  await setup({ tasks: LIVE });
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
  await setup({ tasks: [] });
  watch();
  await userEvent.click(within(strip()).getByRole("button", { name: "Take over" }));
  expect(screen.queryByRole("alertdialog")).toBeNull();
  expect(sent()).toEqual([{ type: "take_over", device: expect.any(String) }]);
});

test("a background_work refusal opens the confirm with the server's tasks, and Cancel dismisses it", async () => {
  await setup();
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
  await setup();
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
  await setup();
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
  await setup({ tasks: LIVE });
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
  await setup({ tasks: [] });
  watch();
  await userEvent.click(within(strip()).getByRole("button", { name: "Take over" }));
  serve({ type: "refused", code: "background_work", background: [] });
  expect(screen.queryByRole("alertdialog")).toBeNull();
  expect(sent()).toEqual([{ type: "take_over", device: expect.any(String) }]);
});

test("the confirm closes when the tasks finish while it is open", async () => {
  const { qc } = await setup({ tasks: LIVE });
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

// --- the input queue (the phone keyboard's text goes through it) ---

const letters = (n: number) =>
  Array.from({ length: n }, (_, i) => String.fromCharCode(97 + (i % 26))).join("");

function queueFor() {
  const out: { type: string; event?: string; key?: string }[] = [];
  const live = {
    current: { driving: true, send: (m: never) => void out.push(m), notify: vi.fn() },
  };
  return { out, live, queue: createInputQueue(live as never) };
}

test("a queue's drain tick that fires after the drive ended sends nothing", async () => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  const { out, live, queue } = queueFor();
  queue.sendText(letters(1000));
  expect(out).toHaveLength(400);
  live.current.driving = false;
  act(() => vi.runAllTimers());
  expect(out).toHaveLength(400);
});

test("a queue cancelled between a batch's down and up sends the matching up while driving", async () => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  const { out, queue } = queueFor();
  queue.sendText(letters(250)); // 400 out, 100 pairs queued
  queue.send({ type: "mouse", event: "press", x: 1, y: 1, button: "left", clicks: 1 });
  queue.sendText(letters(200));
  act(() => {
    vi.advanceTimersByTime(0);
  });
  expect(out).toHaveLength(800);
  const last = out.at(-1);
  expect(last).toMatchObject({ event: "down" });
  queue.cancel();
  expect(out.slice(800)).toEqual([{ type: "key", event: "up", key: String(last?.key) }]);
  act(() => vi.runAllTimers());
  expect(out).toHaveLength(801);
});
