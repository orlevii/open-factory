import { viewportClientMessageSchema } from "@brownie/shared";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { TooltipProvider } from "@/components/ui/tooltip";
import { type Session, sessionQueryOptions } from "@/lib/session";
import { fakeMatchMedia } from "@/test/fake-match-media";
import { Viewport } from "./index";
import { lastWs, minted, stubViewportGlobals } from "./testing/fake-ws";
import { ANDROID_UA, fakeVirtualKeyboard, fakeVisualViewport, userAgent } from "./testing/phone";

const agent = { ref: "agent-1", name: "Dev" };
const me = { ref: "me", name: "Or Levi" };
const ago = (ms: number) => new Date(Date.now() - ms).toISOString();

/** The strip and the frame on a touch screen; `dropFrame` unmounts the frame (the provider stays). */
async function setup() {
  fakeMatchMedia.install(false, { coarse: true });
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
  const tree = (frame: boolean) => (
    <QueryClientProvider client={qc}>
      <TooltipProvider>
        <Viewport.Provider agent={agent} available browserView>
          <Viewport.Strip />
          {frame && <Viewport.Frame />}
        </Viewport.Provider>
      </TooltipProvider>
    </QueryClientProvider>
  );
  const view = render(tree(true));
  await minted();
  act(() => lastWs().open());
  return { dropFrame: () => view.rerender(tree(false)) };
}
const serve = (m: unknown) => act(() => lastWs().serve(m));
const control = (o: object) => serve({ type: "control", viewers: { count: 0, names: [] }, ...o });
/** Driving a live browser (the Keyboard toggle is there only while one is). */
const drive = () => {
  serve({ type: "browser", state: "awake" });
  control({ phase: "driving", driver: { ...me, since: ago(1_000) }, you: "driver" });
};
const watch = () => control({ phase: "watching", driver: null, you: "viewer" });
const input = () => lastWs().sent.filter((m) => m.type === "key" || m.type === "mouse");
const toggle = () => screen.getByRole("button", { name: "Keyboard" });
// A password field has no role: it is found by its label.
const field = () => screen.getByLabelText("Type in Dev's browser") as HTMLInputElement;
const strip = () => screen.getByRole("region", { name: "Browser control" });

/** A `beforeinput` as a phone keyboard fires it; `paste` is the text a paste or replacement carries in
 *  its DataTransfer (Safari), `replaced` the range it replaces. */
function beforeInput(
  inputType: string,
  o: {
    data?: string | null;
    paste?: string;
    replaced?: number;
    cancelable?: boolean;
  } = {},
) {
  const e = new InputEvent("beforeinput", {
    inputType,
    data: o.data ?? null,
    bubbles: true,
    cancelable: o.cancelable ?? true,
  });
  if (o.paste !== undefined) {
    const text = o.paste;
    Object.defineProperty(e, "dataTransfer", {
      value: { getData: (t: string) => (t === "text/plain" ? text : "") },
    });
  }
  if (o.replaced !== undefined) {
    const end = o.replaced;
    Object.defineProperty(e, "getTargetRanges", {
      value: () => [{ startOffset: 0, endOffset: end }],
    });
  }
  return fireEvent(field(), e);
}
/** What the browser does after an uncancelled `beforeinput`: the text lands, then `input` fires. */
function landed(inputType: string, value: string, data: string | null = value) {
  field().value = value;
  fireEvent(field(), new InputEvent("input", { inputType, data, bubbles: true }));
}
const pair = (key: string, text: string | undefined = key) => [
  { type: "key", event: "down", key, ...(text !== undefined ? { text } : {}) },
  { type: "key", event: "up", key },
];
const pairs = (s: string) => Array.from(s).flatMap((c) => pair(c));
const backspace = [
  { type: "key", event: "down", key: "Backspace", code: "Backspace" },
  { type: "key", event: "up", key: "Backspace", code: "Backspace" },
];

const matchMedia = window.matchMedia;
beforeEach(() => stubViewportGlobals());
afterEach(() => {
  window.matchMedia = matchMedia;
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

test("the Keyboard toggle focuses the hidden field inside the tap, and says it is pressed", async () => {
  await setup();
  drive();
  expect(toggle()).toHaveAttribute("aria-pressed", "false");
  // iOS raises its keyboard only for a focus inside the user's own gesture: during the click itself,
  // not in an effect after it.
  let focusedDuringClick = false;
  let inClick = false;
  const enter = () => {
    inClick = true;
  };
  const leave = () => {
    inClick = false;
  };
  document.addEventListener("click", enter, true);
  window.addEventListener("click", leave);
  field().addEventListener("focus", () => {
    focusedDuringClick = inClick;
  });
  try {
    // Pressing the toggle never takes focus from the field first (which would drop the keyboard).
    expect(fireEvent.mouseDown(toggle())).toBe(false);
    fireEvent.click(toggle());
  } finally {
    document.removeEventListener("click", enter, true);
    window.removeEventListener("click", leave);
  }
  expect(focusedDuringClick).toBe(true);
  expect(field()).toHaveFocus();
  expect(toggle()).toHaveAttribute("aria-pressed", "true");
  fireEvent.click(toggle());
  expect(field()).not.toHaveFocus();
  expect(toggle()).toHaveAttribute("aria-pressed", "false");
});

test("on a phone the frame's ring follows focus-within: it stays while the hidden field inside the box has focus", async () => {
  await setup();
  drive();
  const box = screen.getByRole("application", { name: "Dev's browser" });
  expect(box).toContainElement(field());
  expect(box).toHaveClass("focus-within:outline-solid", "focus-within:outline-ring");
  expect(box.className).not.toMatch(/(^|\s)focus:outline/);
  fireEvent.click(toggle());
  expect(field()).toHaveFocus();
  expect(box.matches(":focus-within")).toBe(true);
});

test("the hidden field doesn't change what is typed", async () => {
  await setup();
  drive();
  expect(field()).toHaveAttribute("autocapitalize", "off");
  expect(field()).toHaveAttribute("autocorrect", "off");
  expect(field()).toHaveAttribute("spellcheck", "false");
});

test("the hidden field is a password field with autocomplete off and no name", async () => {
  await setup();
  drive();
  // Keyboards commit a password field per character (no word sitting composed in it), iOS uses secure
  // entry, and there is nothing to offer to save.
  expect(field()).toHaveAttribute("type", "password");
  expect(field()).toHaveAttribute("autocomplete", "off");
  expect(field()).not.toHaveAttribute("name");
  expect(field()).not.toHaveAttribute("id");
});

test("text an autofill writes straight into the field is sent, then wiped", async () => {
  await setup();
  drive();
  act(() => field().focus());
  // No beforeinput: the value is just there when `input` fires.
  field().value = "hunter2😀";
  fireEvent(field(), new Event("input", { bubbles: true }));
  expect(input()).toEqual(pairs("hunter2😀"));
  expect(field().value).toBe("");
  // A handled (cancelled) beforeinput leaves nothing for a later autofill to be mistaken for.
  beforeInput("insertText", { data: "a" });
  field().value = "b";
  fireEvent(field(), new Event("input", { bubbles: true }));
  expect(input()).toEqual([...pairs("hunter2😀"), ...pairs("a"), ...pairs("b")]);
});

test("a replaced emoji is one Backspace", async () => {
  await setup();
  drive();
  act(() => field().focus());
  // An uncancellable insert left "a😀" in the field, all of it selected (3 UTF-16 units, 2 characters).
  field().value = "a😀";
  field().setSelectionRange(0, 3);
  beforeInput("insertReplacementText", { paste: "b" });
  expect(input()).toEqual([...backspace, ...backspace, ...pairs("b")]);
});

test("insertFromPaste of a password sends one pair per character and leaves the input empty", async () => {
  await setup();
  drive();
  act(() => field().focus());
  const password = "P@ss w0rd!#é😀";
  // Chrome carries the pasted text in `data`; Safari in the DataTransfer.
  expect(beforeInput("insertFromPaste", { data: password })).toBe(false);
  expect(beforeInput("insertFromPaste", { paste: password })).toBe(false);
  expect(field().value).toBe("");
  expect(input()).toEqual([...pairs(password), ...pairs(password)]);
  for (const m of input()) expect(viewportClientMessageSchema.safeParse(m).success).toBe(true);
});

test("text that lands anyway (an uncancellable beforeinput) is sent once and cleared", async () => {
  await setup();
  drive();
  act(() => field().focus());
  beforeInput("insertText", { data: "a", cancelable: false });
  landed("insertText", "a");
  expect(field().value).toBe("");
  expect(input()).toEqual(pairs("a"));
});

test.each([
  ["insertText", { data: "x" }, pairs("x")],
  ["deleteContentBackward", {}, backspace],
  ["insertLineBreak", {}, pair("Enter", "\r")],
])("%s goes to the browser as keys", async (inputType, o, expected) => {
  await setup();
  drive();
  act(() => field().focus());
  expect(beforeInput(inputType, o)).toBe(false);
  expect(input()).toEqual(expected);
  expect(field().value).toBe("");
});

test("Backspace and Enter on the empty field still go (no beforeinput fires there)", async () => {
  await setup();
  drive();
  act(() => field().focus());
  expect(fireEvent.keyDown(field(), { key: "Backspace", code: "Backspace", keyCode: 8 })).toBe(
    false,
  );
  expect(fireEvent.keyDown(field(), { key: "Enter", code: "Enter", keyCode: 13 })).toBe(false);
  // An IME's own keys (keyCode 229) are its business.
  fireEvent.keyDown(field(), { key: "Backspace", keyCode: 229 });
  expect(input()).toEqual([...backspace, ...pair("Enter", "\r")]);
});

test("composition text waits for compositionend", async () => {
  await setup();
  drive();
  act(() => field().focus());
  fireEvent.compositionStart(field(), { data: "" });
  beforeInput("insertCompositionText", { data: "に", cancelable: false });
  landed("insertCompositionText", "に");
  beforeInput("insertCompositionText", { data: "日本", cancelable: false });
  landed("insertCompositionText", "日本");
  expect(input()).toEqual([]);
  fireEvent.compositionEnd(field(), { data: "日本" });
  expect(input()).toEqual(pairs("日本"));
  expect(field().value).toBe("");
});

test("insertReplacementText deletes then inserts", async () => {
  await setup();
  drive();
  act(() => field().focus());
  expect(beforeInput("insertReplacementText", { replaced: 3, paste: "cat" })).toBe(false);
  expect(input()).toEqual([...backspace, ...backspace, ...backspace, ...pairs("cat")]);
  expect(field().value).toBe("");
});

test("typed text never reaches the console, storage or the page", async () => {
  const logs = (["log", "info", "warn", "error", "debug"] as const).map((k) =>
    vi.spyOn(console, k).mockImplementation(() => {}),
  );
  const stored = vi.spyOn(Storage.prototype, "setItem");
  await setup();
  drive();
  act(() => field().focus());
  const secret = "hunter2-Sécret";
  beforeInput("insertFromPaste", { data: secret });
  beforeInput("insertText", { data: "hunter3", cancelable: false });
  landed("insertText", "hunter3");
  for (const spy of logs)
    for (const call of spy.mock.calls) expect(JSON.stringify(call)).not.toContain("hunter");
  for (const call of stored.mock.calls) expect(JSON.stringify(call)).not.toContain("hunter");
  expect(document.documentElement.outerHTML).not.toContain("hunter");
  expect(field().value).toBe("");
});

const letters = (n: number) =>
  Array.from({ length: n }, (_, i) => String.fromCharCode(97 + (i % 26))).join("");

test("a huge paste is cut at 2,000 characters and the strip says so", async () => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  await setup();
  drive();
  act(() => field().focus());
  const text = letters(5000);
  beforeInput("insertFromPaste", { data: text });
  expect(input()).toHaveLength(400);
  expect(within(strip()).getByRole("status")).toHaveTextContent(
    "Pasted the first 2,000 characters",
  );
  act(() => vi.runAllTimers());
  expect(input()).toHaveLength(4000);
  expect(
    input()
      .filter((m) => m.event === "down")
      .map((m) => m.key)
      .join(""),
  ).toBe(text.slice(0, 2000));
});

test("the field losing focus stops the rest of a paste", async () => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  await setup();
  drive();
  act(() => field().focus());
  beforeInput("insertFromPaste", { data: letters(1000) });
  expect(input()).toHaveLength(400);
  act(() => field().blur());
  act(() => vi.runAllTimers());
  expect(input()).toHaveLength(400);
});

test("when the drive ends the keyboard and its field go, and nothing more is sent", async () => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  await setup();
  drive();
  act(() => field().focus());
  const el = field();
  beforeInput("insertFromPaste", { data: letters(1000) });
  watch();
  expect(screen.queryByRole("button", { name: "Keyboard" })).toBeNull();
  expect(screen.queryByLabelText("Type in Dev's browser")).toBeNull();
  // A late event on the old field sends nothing either.
  el.dispatchEvent(new InputEvent("beforeinput", { inputType: "insertText", data: "q" }));
  act(() => vi.runAllTimers());
  expect(input()).toHaveLength(400);
});

test("leaving the Browser view stops the rest of a paste", async () => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  const { dropFrame } = await setup();
  drive();
  act(() => field().focus());
  beforeInput("insertFromPaste", { data: letters(1000) });
  expect(input()).toHaveLength(400);
  dropFrame();
  act(() => vi.runAllTimers());
  expect(input()).toHaveLength(400);
});

test("aria-pressed follows visualViewport height below innerHeight by more than 120px", async () => {
  const vv = fakeVisualViewport(window.innerHeight);
  try {
    await setup();
    drive();
    expect(toggle()).toHaveAttribute("aria-pressed", "false");
    // The field's focus alone isn't the keyboard (Android keeps it focused for the whole drive).
    act(() => field().focus());
    expect(toggle()).toHaveAttribute("aria-pressed", "false");
    vv.resize(window.innerHeight - 120);
    expect(toggle()).toHaveAttribute("aria-pressed", "false");
    vv.resize(window.innerHeight - 121);
    expect(toggle()).toHaveAttribute("aria-pressed", "true");
    // Up however it came up: pressing it now closes it.
    fireEvent.click(toggle());
    expect(field()).not.toHaveFocus();
    vv.resize(window.innerHeight);
    expect(toggle()).toHaveAttribute("aria-pressed", "false");
  } finally {
    vv.remove();
  }
});

test("a toggle-opened keyboard survives focus{editable:false}; Hand back closes it", async () => {
  userAgent(ANDROID_UA);
  const { vk, geometry, remove } = fakeVirtualKeyboard();
  try {
    await setup();
    drive();
    expect(vk.overlaysContent).toBe(true);
    expect(field()).toHaveAttribute("inputmode", "none");
    expect(field()).toHaveAttribute("virtualkeyboardpolicy", "manual");
    fireEvent.click(toggle());
    expect(field()).toHaveFocus();
    expect(field()).toHaveAttribute("inputmode", "text");
    expect(vk.show).toHaveBeenCalledTimes(1);
    geometry(300);
    expect(toggle()).toHaveAttribute("aria-pressed", "true");
    // The page check can't see every field (a canvas editor): the override holds.
    serve({ type: "focus", editable: false });
    expect(vk.hide).not.toHaveBeenCalled();
    expect(field()).toHaveAttribute("inputmode", "text");
    // Hand back: the drive ends, and the keyboard goes with it.
    fireEvent.click(within(strip()).getByRole("button", { name: "Hand back" }));
    watch();
    expect(vk.hide).toHaveBeenCalled();
    expect(vk.overlaysContent).toBe(false);
  } finally {
    remove();
  }
});

test("the toggle closes a keyboard it opened, and a later focus{editable:false} then closes one the page opened", async () => {
  userAgent(ANDROID_UA);
  const { vk, geometry, remove } = fakeVirtualKeyboard();
  try {
    await setup();
    drive();
    fireEvent.click(toggle());
    geometry(300);
    fireEvent.click(toggle());
    expect(vk.hide).toHaveBeenCalledTimes(1);
    expect(field()).toHaveAttribute("inputmode", "none");
    geometry(0);
    expect(toggle()).toHaveAttribute("aria-pressed", "false");
    // No override any more: the page's own answers drive it.
    serve({ type: "focus", editable: true, rect: { x: 0, y: 0, width: 10, height: 10 } });
    expect(vk.show).toHaveBeenCalledTimes(2);
    serve({ type: "focus", editable: false });
    expect(vk.hide).toHaveBeenCalledTimes(2);
  } finally {
    remove();
  }
});

test("Android: a page's focus{editable:true} leaves the keyboard alone while another field of ours has focus", async () => {
  userAgent(ANDROID_UA);
  const { vk, remove } = fakeVirtualKeyboard();
  const other = document.createElement("input");
  document.body.append(other);
  try {
    await setup();
    drive();
    act(() => other.focus());
    serve({ type: "focus", editable: true, rect: { x: 0, y: 0, width: 10, height: 10 } });
    expect(vk.show).not.toHaveBeenCalled();
    expect(other).toHaveFocus();
    expect(field()).toHaveAttribute("inputmode", "none");
  } finally {
    other.remove();
    remove();
  }
});
