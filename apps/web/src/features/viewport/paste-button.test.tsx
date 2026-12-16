import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { TooltipProvider } from "@/components/ui/tooltip";
import { formatTime } from "@/features/session/format";
import { type Session, sessionQueryOptions } from "@/lib/session";
import { fakeMatchMedia } from "@/test/fake-match-media";
import { Viewport } from "./index";
import { lastWs, minted, stubViewportGlobals } from "./testing/fake-ws";
import { ANDROID_UA, IPHONE_UA, userAgent } from "./testing/phone";

const agent = { ref: "agent-1", name: "Dev" };
const me = { ref: "me", name: "Or Levi" };
const ago = (ms: number) => new Date(Date.now() - ms).toISOString();

/** A phone (coarse pointer) driving a live browser, with the strip and the frame. */
async function setup({ touch = true } = {}) {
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
  serve({ type: "browser", state: "awake" });
  control({ phase: "driving", driver: { ...me, since: ago(1_000) }, you: "driver" });
}
const serve = (m: unknown) => act(() => lastWs().serve(m));
const control = (o: object) => serve({ type: "control", viewers: { count: 0, names: [] }, ...o });
const strip = () => screen.getByRole("region", { name: "Browser control" });
const pasteButton = () => within(strip()).getByRole("button", { name: "Paste" });
const pastes = () => lastWs().sent.filter((m) => m.type === "paste");
const notice = () => within(strip()).getByRole("status");
const row = () => within(strip()).getByRole("textbox", { name: "Paste here" });
const keyboardField = () => screen.getByLabelText("Type in Dev's browser");

/** `navigator.clipboard`: `readText` as given, or none at all. */
function clipboard(readText?: () => Promise<string>) {
  Object.defineProperty(navigator, "clipboard", {
    configurable: true,
    value: readText ? { readText } : undefined,
  });
}

const matchMedia = window.matchMedia;
beforeEach(() => stubViewportGlobals());
afterEach(() => {
  window.matchMedia = matchMedia;
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  Reflect.deleteProperty(navigator, "clipboard");
  Reflect.deleteProperty(navigator, "permissions");
});

test("the strip's order on a phone is Zoom, Keyboard, Paste, then Hand back", async () => {
  await setup();
  const names = within(strip())
    .getAllByRole("button")
    .map((b) => b.textContent);
  expect(names).toEqual(["Zoom", "Keyboard", "Paste", "Hand back"]);
});

test("a desktop's driving strip has no Paste button", async () => {
  await setup({ touch: false });
  expect(within(strip()).queryByRole("button", { name: "Paste" })).toBeNull();
});

test("Paste calls clipboard.readText and sends one paste", async () => {
  const readText = vi.fn(async () => "correct horse S3cret!");
  clipboard(readText);
  await setup();
  await userEvent.click(pasteButton());
  expect(readText).toHaveBeenCalledTimes(1);
  expect(pastes()).toEqual([{ type: "paste", text: "correct horse S3cret!" }]);
  // The remote field shows it: the strip says nothing, never the length.
  expect(notice()).toBeEmptyDOMElement();
  expect(within(strip()).queryByRole("textbox", { name: "Paste here" })).toBeNull();
});

test("on an iPhone a NotAllowedError after a dismissal does nothing", async () => {
  userAgent(IPHONE_UA);
  clipboard(async () => {
    throw new DOMException("dismissed", "NotAllowedError");
  });
  await setup();
  await userEvent.click(pasteButton());
  expect(pastes()).toEqual([]);
  expect(notice()).toBeEmptyDOMElement();
  expect(within(strip()).queryByRole("textbox", { name: "Paste here" })).toBeNull();
});

test("on Android a NotAllowedError (the permission denied) opens the 'Paste here' row", async () => {
  userAgent(ANDROID_UA);
  clipboard(async () => {
    throw new DOMException("denied", "NotAllowedError");
  });
  await setup();
  await userEvent.click(pasteButton());
  expect(row()).toHaveFocus();
  expect(pastes()).toEqual([]);
});

test("on an iPhone with clipboard-read denied, a NotAllowedError opens the 'Paste here' row", async () => {
  userAgent(IPHONE_UA);
  Object.defineProperty(navigator, "permissions", {
    configurable: true,
    value: { query: async () => ({ state: "denied" }) },
  });
  clipboard(async () => {
    throw new DOMException("denied", "NotAllowedError");
  });
  await setup();
  await userEvent.click(pasteButton());
  expect(row()).toHaveFocus();
});

test("readText throwing anything else opens the 'Paste here' row", async () => {
  clipboard(async () => {
    throw new TypeError("not supported");
  });
  await setup();
  await userEvent.click(pasteButton());
  expect(row()).toHaveFocus();
});

test("readText missing opens the 'Paste here' row; its paste sends one paste, wipes the field and collapses to 'Pasted · <time>'", async () => {
  clipboard();
  await setup();
  await userEvent.click(pasteButton());
  const field = row() as HTMLInputElement;
  expect(field).toHaveFocus();
  expect(field).toHaveAttribute("type", "text");
  expect(field).toHaveAttribute("autocomplete", "off");
  expect(field).not.toHaveAttribute("name");
  expect(field).toHaveValue("");
  expect(field.className).toContain("text-base");
  expect(strip()).toHaveTextContent("Long-press the field and choose Paste.");
  expect(within(strip()).getByRole("button", { name: "Cancel" })).toBeInTheDocument();
  field.value = "leftover";
  const notPrevented = fireEvent.paste(field, {
    clipboardData: { getData: (t: string) => (t === "text/plain" ? "482913" : "") },
  });
  expect(notPrevented).toBe(false);
  expect(pastes()).toEqual([{ type: "paste", text: "482913" }]);
  expect(field.value).toBe("");
  expect(within(strip()).queryByRole("textbox", { name: "Paste here" })).toBeNull();
  const at = notice().textContent ?? "";
  expect(at).toMatch(/^Pasted · /);
  expect(at).toBe(`Pasted · ${formatTime(new Date().toISOString())}`);
  // The text and its length are never shown.
  expect(strip()).not.toHaveTextContent("482913");
  expect(pasteButton()).toHaveFocus();
});

test("the row's insertFromPaste sends one paste too", async () => {
  clipboard();
  await setup();
  await userEvent.click(pasteButton());
  const e = new InputEvent("beforeinput", {
    inputType: "insertFromPaste",
    data: "from the menu",
    bubbles: true,
    cancelable: true,
  });
  act(() => {
    row().dispatchEvent(e);
  });
  expect(e.defaultPrevented).toBe(true);
  expect(pastes()).toEqual([{ type: "paste", text: "from the menu" }]);
  expect(within(strip()).queryByRole("textbox", { name: "Paste here" })).toBeNull();
});

test("Esc collapses the row and focus returns to Paste", async () => {
  clipboard();
  await setup();
  await userEvent.click(pasteButton());
  expect(row()).toHaveFocus();
  await userEvent.keyboard("{Escape}");
  expect(within(strip()).queryByRole("textbox", { name: "Paste here" })).toBeNull();
  expect(pasteButton()).toHaveFocus();
  expect(pastes()).toEqual([]);
});

test("Cancel collapses the row; focus returns to the keyboard field when the keyboard was up", async () => {
  clipboard();
  await setup();
  act(() => keyboardField().focus());
  await userEvent.click(pasteButton());
  expect(row()).toHaveFocus();
  await userEvent.click(within(strip()).getByRole("button", { name: "Cancel" }));
  expect(within(strip()).queryByRole("textbox", { name: "Paste here" })).toBeNull();
  expect(keyboardField()).toHaveFocus();
});

test("after focus{editable:false}, Paste shows 'Tap a text field first, then Paste.' and sends nothing", async () => {
  const readText = vi.fn(async () => "x");
  clipboard(readText);
  await setup();
  serve({ type: "focus", editable: false });
  await userEvent.click(pasteButton());
  expect(readText).not.toHaveBeenCalled();
  expect(pastes()).toEqual([]);
  expect(notice()).toHaveTextContent("Tap a text field first, then Paste.");
  // It stays enabled: the rect can be stale.
  expect(pasteButton()).toBeEnabled();
  expect(pasteButton()).not.toHaveAttribute("aria-disabled");
});

test("mousedown on Paste doesn't blur the keyboard field", async () => {
  await setup();
  act(() => keyboardField().focus());
  expect(fireEvent.mouseDown(pasteButton())).toBe(false);
  expect(keyboardField()).toHaveFocus();
});

test("a paste over the wire's limit is cut and the strip says so", async () => {
  clipboard(async () => "a".repeat(10_050));
  await setup();
  await userEvent.click(pasteButton());
  expect(pastes()).toEqual([{ type: "paste", text: "a".repeat(10_000) }]);
  expect(notice()).toHaveTextContent("Pasted the first 10,000 characters");
});

test("after a paste or a tapped Cancel, focus returns to Paste without a ring; Esc keeps it", async () => {
  clipboard();
  await setup();
  const focus = vi.spyOn(HTMLElement.prototype, "focus");
  const onPaste = () =>
    focus.mock.contexts.flatMap((el, i) => (el === pasteButton() ? [focus.mock.calls[i]] : []));
  await userEvent.click(pasteButton());
  fireEvent.paste(row(), { clipboardData: { getData: () => "482913" } });
  expect(pasteButton()).toHaveFocus();
  expect(onPaste().at(-1)).toEqual([{ focusVisible: false }]);
  await userEvent.click(pasteButton());
  await userEvent.click(within(strip()).getByRole("button", { name: "Cancel" }));
  expect(pasteButton()).toHaveFocus();
  expect(onPaste().at(-1)).toEqual([{ focusVisible: false }]);
  await userEvent.click(pasteButton());
  await userEvent.keyboard("{Escape}");
  expect(pasteButton()).toHaveFocus();
  expect(onPaste().at(-1)).toEqual([{ focusVisible: true }]);
});

test("the row closes when the source stops being live", async () => {
  clipboard();
  await setup();
  await userEvent.click(pasteButton());
  expect(row()).toHaveFocus();
  serve({ type: "browser", state: "unreachable" });
  expect(within(strip()).queryByRole("textbox", { name: "Paste here" })).toBeNull();
});
