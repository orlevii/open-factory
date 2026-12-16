import { act, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { TooltipProvider } from "@/components/ui/tooltip";
import { fakeMatchMedia } from "@/test/fake-match-media";
import { Viewport } from "./index";
import { lastWs, minted, stubViewportGlobals } from "./testing/fake-ws";

const agent = { ref: "agent-1", name: "Dev" };
const me = { ref: "me", name: "Or Levi" };
const ago = (ms: number) => new Date(Date.now() - ms).toISOString();

async function setup() {
  const view = render(
    <TooltipProvider>
      <Viewport.Provider agent={agent} available browserView>
        <Viewport.Chrome>
          <Viewport.Tabs />
          <Viewport.Address />
        </Viewport.Chrome>
        <Viewport.Frame />
      </Viewport.Provider>
    </TooltipProvider>,
  );
  await minted();
  act(() => lastWs().open());
  serve({ type: "browser", state: "awake" });
  return view;
}
const serve = (m: unknown) => act(() => lastWs().serve(m));
const control = (o: object) => serve({ type: "control", viewers: { count: 0, names: [] }, ...o });
const drive = () =>
  control({ phase: "driving", driver: { ...me, since: ago(1_000) }, you: "driver" });
/** The browser shows one tab at `url`. */
const page = (url: string, title = "A page") =>
  serve({ type: "tabs", tabs: [{ id: "t1", url, title }], active: "t1" });
const sent = () => lastWs().sent.filter((m) => m.type !== "ack");
const field = () => screen.getByRole("textbox", { name: "Address" });
const frameBox = () => screen.getByRole("application", { name: "Dev's browser" });
/** The frame's paste sink: it holds the frame's focus with a fine pointer (browser spec §8.5). */
const sink = () => screen.getByRole("textbox", { name: "Dev's browser" });

const realMatchMedia = window.matchMedia;
beforeEach(() => stubViewportGlobals());
afterEach(() => {
  window.matchMedia = realMatchMedia;
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

// --- The URL at rest (the page line's rules, browser spec §8.4) ---

test.each([
  ["an IDN host shows as punycode", "https://shop.bücher.de/a", "xn--bcher-kva.de"],
  ["the registrable domain is the last two labels", "https://docs.github.com/x", "github.com"],
  ["a two-part public suffix takes three labels", "https://www.bbc.co.uk/news", "bbc.co.uk"],
])("%s", async (_name, url, registrable) => {
  await setup();
  page(url);
  expect(screen.getByText(registrable)).toBeInTheDocument();
  expect(screen.queryByText(/bücher/)).toBeNull();
});

test.each([
  ["a bare host with a port", "localhost:3000"],
  ["an https URL with a port", "https://x.test:8443/a"],
  ["an unparseable URL", "not a url:9999"],
])("the port never shows: %s", async (_name, url) => {
  const { container } = await setup();
  page(url, "");
  expect(container).not.toHaveTextContent(/3000|8443|9999/);
});

test("http is marked Not secure and the title is text, never a link", async () => {
  await setup();
  page("http://example.com/login", "<b>Sign in</b>");
  expect(screen.getByText("Not secure")).toBeInTheDocument();
  expect(screen.getAllByText("<b>Sign in</b>").length).toBeGreaterThan(0);
  expect(screen.queryByRole("link")).toBeNull();
  page("https://example.com/login");
  expect(screen.queryByText("Not secure")).toBeNull();
});

test("a viewer's address opens the page title's tooltip from the keyboard, its controls shown", async () => {
  await setup();
  page("https://example.com/", "Sign in‮gnp.exe");
  await userEvent.tab();
  expect(document.activeElement).toHaveTextContent("example.com");
  const tip = await screen.findByRole("tooltip");
  expect(tip).toHaveTextContent("Sign in⟨U+202E⟩gnp.exe");
  expect(tip).not.toHaveTextContent("‮");
});

// --- The driver's edit mode ---

test("focusing the address shows the full href and selects all of it", async () => {
  await setup();
  drive();
  page("https://docs.example.com/a?b=1");
  act(() => field().focus());
  const f = field() as HTMLInputElement;
  expect(f.value).toBe("https://docs.example.com/a?b=1");
  expect([f.selectionStart, f.selectionEnd]).toEqual([0, f.value.length]);
});

test("a tabs update while the address has focus doesn't change it", async () => {
  await setup();
  drive();
  page("https://example.com/a");
  act(() => field().focus());
  await userEvent.keyboard("exa");
  page("https://example.com/redirected");
  expect(field()).toHaveValue("exa");
});

test("Enter sends navigate, shows the live URL again and puts focus back in the frame", async () => {
  await setup();
  drive();
  page("https://example.com/a");
  act(() => field().focus());
  await userEvent.keyboard("example.org/b{Enter}");
  expect(sent().at(-1)).toEqual({ type: "navigate", url: "https://example.org/b" });
  expect(sink()).toHaveFocus();
  expect(field()).toHaveValue("https://example.com/a");
});

test("Esc restores the URL and puts focus back in the frame", async () => {
  await setup();
  drive();
  page("https://example.com/a");
  act(() => field().focus());
  await userEvent.keyboard("something else{Escape}");
  expect(field()).toHaveValue("https://example.com/a");
  expect(sink()).toHaveFocus();
  expect(sent().filter((m) => m.type === "navigate")).toEqual([]);
});

test("'cats near me' shows the error in a popover that never moves the frame, and the fix closes it", async () => {
  await setup();
  drive();
  page("https://example.com/a");
  const chrome = document.querySelector("[data-browser-chrome]") as HTMLElement;
  const shape = () => [...chrome.querySelectorAll("*")].map((e) => e.tagName).join(" ");
  act(() => field().focus());
  const before = shape();
  await userEvent.keyboard("cats near me{Enter}");
  const alert = await screen.findByRole("alert");
  expect(alert).toHaveTextContent("Type a web address (http or https)");
  expect(field()).toHaveAttribute("aria-invalid", "true");
  expect(field()).toHaveFocus();
  // No line is reserved or added: the popover is portalled out of the chrome bar (whose height is fixed),
  // and the chrome holds the same elements.
  expect(chrome.contains(alert)).toBe(false);
  expect(frameBox().contains(alert)).toBe(false);
  expect(shape()).toBe(before);
  expect(sent().filter((m) => m.type === "navigate")).toEqual([]);
  // The keystroke that fixes it closes it.
  await userEvent.clear(field());
  await userEvent.keyboard("cats.example");
  expect(screen.queryByRole("alert")).toBeNull();
  expect(field()).not.toHaveAttribute("aria-invalid", "true");
});

test.each([
  ["⌘L", { metaKey: true }],
  ["Ctrl+L", { ctrlKey: true }],
])("%s in the frame focuses the address field and sends no key", async (_name, mods) => {
  await setup();
  drive();
  page("https://example.com/a");
  expect(sink()).toHaveFocus();
  fireEvent.keyDown(sink(), { key: "l", code: "KeyL", ...mods });
  expect(field()).toHaveFocus();
  expect(sent().filter((m) => m.type === "key")).toEqual([]);
});

test("a page that isn't http(s) shows no nameless button: the title is plain text", async () => {
  await setup();
  page("chrome-error://chromewebdata/", "This site can't be reached");
  expect(screen.queryByRole("button")).toBeNull();
  // The tab and the address row both show it.
  expect(screen.getAllByText("This site can't be reached")).toHaveLength(2);
});

// --- The phone ---

test("on a phone editing selects the whole URL but scrolls the field to its start", async () => {
  fakeMatchMedia.install(true);
  await setup();
  drive();
  page("https://accounts.example.com/a?b=1");
  const set = vi.spyOn(Element.prototype, "scrollLeft", "set");
  await userEvent.click(screen.getByRole("button", { name: /^Edit address/ }));
  const f = field() as HTMLInputElement;
  expect([f.selectionStart, f.selectionEnd]).toEqual([0, f.value.length]);
  expect(set).toHaveBeenCalledWith(0);
  set.mockRestore();
});

test("on a phone a long host wraps at its dots, never truncated", async () => {
  fakeMatchMedia.install(true);
  await setup();
  drive();
  page("https://accounts.northwind-secure-portal.example.co.uk/");
  const btn = screen.getByRole("button", { name: /^Edit address/ });
  expect(btn).toHaveTextContent("accounts.northwind-secure-portal.example.co.uk");
  expect(btn.querySelectorAll("wbr").length).toBeGreaterThan(2);
  expect(btn.className).not.toMatch(/overflow-hidden|truncate/);
});

test("on a phone the driver taps the host to type an address, Enter is Go, Cancel goes back", async () => {
  fakeMatchMedia.install(true);
  await setup();
  drive();
  page("https://www.example.com/a");
  expect(screen.queryByRole("textbox", { name: "Address" })).toBeNull();
  await userEvent.click(screen.getByRole("button", { name: "Edit address: www.example.com" }));
  expect(field()).toHaveFocus();
  expect(field()).toHaveAttribute("enterkeyhint", "go");
  expect(field()).toHaveAttribute("inputmode", "url");
  await userEvent.click(screen.getByRole("button", { name: "Cancel" }));
  expect(screen.queryByRole("textbox", { name: "Address" })).toBeNull();
  await userEvent.click(screen.getByRole("button", { name: "Edit address: www.example.com" }));
  await userEvent.clear(field());
  await userEvent.keyboard("example.org{Enter}");
  expect(sent().at(-1)).toEqual({ type: "navigate", url: "https://example.org/" });
  expect(screen.queryByRole("textbox", { name: "Address" })).toBeNull();
});

test.each([
  ["⌘L", { metaKey: true }],
  ["Ctrl+L", { ctrlKey: true }],
])("on a phone %s in the frame starts the address edit, and sends no key", async (_name, mods) => {
  fakeMatchMedia.install(true);
  await setup();
  drive();
  page("https://example.com/a");
  expect(sink()).toHaveFocus();
  fireEvent.keyDown(sink(), { key: "l", code: "KeyL", ...mods });
  expect(field()).toHaveFocus();
  expect(sent().filter((m) => m.type === "key")).toEqual([]);
});

test("on a phone a viewer sees the host only, never a field", async () => {
  fakeMatchMedia.install(true);
  await setup();
  page("https://www.example.com/a/long/path");
  expect(screen.getByText("example.com")).toBeInTheDocument();
  expect(screen.queryByText(/long\/path/)).toBeNull();
  expect(screen.queryByRole("button", { name: /^Edit address/ })).toBeNull();
});
