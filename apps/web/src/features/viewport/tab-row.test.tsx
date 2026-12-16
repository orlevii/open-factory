import { act, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { TooltipProvider } from "@/components/ui/tooltip";
import { endAnimation } from "@/test/end-animation";
import { fakeMatchMedia } from "@/test/fake-match-media";
import { Viewport } from "./index";
import { lastWs, minted, stubViewportGlobals } from "./testing/fake-ws";

const agent = { ref: "agent-1", name: "Dev" };
const me = { ref: "me", name: "Or Levi" };
const ago = (ms: number) => new Date(Date.now() - ms).toISOString();

type Tab = { id: string; url: string; title: string };
const tab = (id: string, o: Partial<Tab> = {}): Tab => ({
  id,
  url: `https://example.com/${id}`,
  title: `Tab ${id}`,
  ...o,
});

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
const showTabs = (tabs: Tab[], active: string | null = tabs[0]?.id ?? null, more?: number) =>
  serve({ type: "tabs", tabs, active, ...(more ? { more } : {}) });
const sent = () => lastWs().sent.filter((m) => m.type.startsWith("tab_"));
const tabList = () => screen.getByRole("list", { name: "Dev's tabs" });
/** The driver's tab buttons' names, in order (the close buttons left out). */
const tabNames = () =>
  within(tabList())
    .getAllByRole("button")
    .filter((b) => !b.getAttribute("aria-label")?.startsWith("Close tab"))
    .map((b) => b.textContent);

const realMatchMedia = window.matchMedia;
beforeEach(() => stubViewportGlobals());
afterEach(() => {
  window.matchMedia = realMatchMedia;
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

test("viewers see the tabs as a list with the active one current, and no buttons", async () => {
  await setup();
  showTabs([tab("a"), tab("b"), tab("c")], "b");
  const items = within(tabList()).getAllByRole("listitem");
  expect(items.map((li) => li.textContent)).toEqual(["Tab a", "Tab b", "Tab c"]);
  expect(items.map((li) => li.getAttribute("aria-current"))).toEqual([null, "true", null]);
  expect(within(tabList()).queryAllByRole("button")).toEqual([]);
});

test("the driver's tabs are one Tab stop: arrows move, Enter activates, Delete closes", async () => {
  await setup();
  drive();
  showTabs([tab("a"), tab("b"), tab("c")], "b");
  // A granted takeover focuses the frame, where Tab goes to the page: start from the document.
  act(() => (document.activeElement as HTMLElement).blur());
  // The tab stop is the active tab; the others and every close button are out of the tab order.
  await userEvent.tab();
  const current = within(tabList()).getByRole("button", { name: "Tab b" });
  expect(current).toHaveFocus();
  expect(current).toHaveAttribute("aria-current", "true");
  await userEvent.tab();
  expect(within(tabList()).getByRole("button", { name: "Tab c" })).not.toHaveFocus();
  expect(tabList().contains(document.activeElement)).toBe(false);
  await userEvent.tab({ shift: true });
  expect(current).toHaveFocus();
  await userEvent.keyboard("{ArrowRight}");
  expect(within(tabList()).getByRole("button", { name: "Tab c" })).toHaveFocus();
  await userEvent.keyboard("{Enter}");
  expect(sent()).toEqual([{ type: "tab_activate", id: "c" }]);
  await userEvent.keyboard("{ArrowLeft}{ArrowLeft}");
  expect(within(tabList()).getByRole("button", { name: "Tab a" })).toHaveFocus();
  await userEvent.keyboard("{Delete}");
  expect(sent().at(-1)).toEqual({ type: "tab_close", id: "a" });
});

test("a tab's close button closes it; the only tab has none", async () => {
  await setup();
  drive();
  showTabs([tab("a"), tab("b")]);
  const close = within(tabList()).getByRole("button", { name: "Close tab: Tab b" });
  expect(close).toHaveAttribute("tabindex", "-1");
  await userEvent.click(close);
  expect(sent()).toEqual([{ type: "tab_close", id: "b" }]);
  showTabs([tab("a")]);
  expect(within(tabList()).queryByRole("button", { name: /^Close tab/ })).toBeNull();
  // Delete on the only tab sends nothing: the server's refusal stays the guard, not the first line.
  act(() => within(tabList()).getByRole("button", { name: "Tab a" }).focus());
  await userEvent.keyboard("{Delete}");
  expect(sent()).toEqual([{ type: "tab_close", id: "b" }]);
});

test("while the pointer is over the row a new tab never moves the others; the order applies when it leaves", async () => {
  await setup();
  drive();
  showTabs([tab("a"), tab("b"), tab("c")]);
  fireEvent.pointerEnter(tabList());
  // Chromium puts a popup next to its opener, mid-row; and a tab closes.
  showTabs([tab("a"), tab("x"), tab("b"), tab("c")]);
  expect(tabNames()).toEqual(["Tab a", "Tab b", "Tab c", "Tab x"]);
  showTabs([tab("a"), tab("x"), tab("c")]);
  expect(tabNames()).toEqual(["Tab a", "Tab c", "Tab x"]);
  fireEvent.pointerLeave(tabList());
  expect(tabNames()).toEqual(["Tab a", "Tab x", "Tab c"]);
});

test("while the row is frozen the tabs keep their widths, so a new tab never shrinks them", async () => {
  await setup();
  drive();
  showTabs([tab("a"), tab("b")]);
  // jsdom has no layout: each slot measures 150px wide.
  vi.spyOn(HTMLLIElement.prototype, "getBoundingClientRect").mockReturnValue(
    DOMRect.fromRect({ width: 150, height: 28 }),
  );
  fireEvent.pointerEnter(tabList());
  showTabs([tab("a"), tab("b"), tab("c")]);
  const flex = () =>
    within(tabList())
      .getAllByRole("listitem")
      .map((li) => li.style.flex);
  expect(flex()).toEqual(["0 0 150px", "0 0 150px", ""]);
  // A closed tab's empty slot keeps its width too.
  showTabs([tab("b"), tab("c")]);
  const slots = tabList().querySelectorAll("li");
  expect((slots[0] as HTMLElement).style.flex).toBe("0 0 150px");
  fireEvent.pointerLeave(tabList());
  expect(flex()).toEqual(["", ""]);
});

test("the focused tab closes: focus moves to its neighbour", async () => {
  await setup();
  drive();
  showTabs([tab("a"), tab("b"), tab("c")], "a");
  act(() => within(tabList()).getByRole("button", { name: "Tab b" }).focus());
  showTabs([tab("a"), tab("c")], "a");
  expect(within(tabList()).getByRole("button", { name: "Tab c" })).toHaveFocus();
});

test("the focus freeze can't stick: every tab gone while one had focus, the next tabs show as they are", async () => {
  await setup();
  drive();
  showTabs([tab("a"), tab("b")], "a");
  act(() => within(tabList()).getByRole("button", { name: "Tab a" }).focus());
  // A browser restart: the old tabs all go (no blur on Firefox or Safari), then new ones arrive.
  showTabs([], null);
  showTabs([tab("x"), tab("y")], "x");
  expect(tabNames()).toEqual(["Tab x", "Tab y"]);
  expect(tabList().querySelectorAll("li")).toHaveLength(2);
});

test("the active marker moves at once while the row is frozen", async () => {
  await setup();
  showTabs([tab("a"), tab("b")], "a");
  fireEvent.pointerEnter(tabList());
  showTabs([tab("a"), tab("b")], "b");
  const items = within(tabList()).getAllByRole("listitem");
  expect(items.map((li) => li.getAttribute("aria-current"))).toEqual([null, "true"]);
});

test.each([
  { name: "an empty title shows the host", t: tab("a", { title: "" }), text: "example.com" },
  {
    name: "about:blank shows New tab",
    t: tab("a", { url: "about:blank", title: "" }),
    text: "New tab",
  },
])("$name", async ({ t, text }) => {
  await setup();
  showTabs([t]);
  expect(within(tabList()).getByRole("listitem")).toHaveTextContent(text);
});

test("more than 50 tabs end with '+N more' as text, not a button", async () => {
  await setup();
  drive();
  const fifty = Array.from({ length: 50 }, (_, i) => tab(`t${i}`));
  showTabs(fifty, "t0", 7);
  const items = within(tabList()).getAllByRole("listitem");
  expect(items).toHaveLength(51);
  expect(items.at(-1)).toHaveTextContent("+7 more");
  expect(within(tabList()).queryByRole("button", { name: /more/ })).toBeNull();
});

test("a title with RLO renders inside a bidi isolate and the host is shown as xn--", async () => {
  await setup();
  showTabs([tab("a", { url: "https://shop.bücher.de/a", title: "Sign in‮gnp.exe" })]);
  const title = within(tabList()).getByText("Sign in⟨U+202E⟩gnp.exe");
  expect(title.closest("bdi")).not.toBeNull();
  expect(tabList()).not.toHaveTextContent("‮");
  expect(screen.getByText("xn--bcher-kva.de")).toBeInTheDocument();
  expect(screen.queryByText(/bücher/)).toBeNull();
});

test("the tab's tooltip is the title, then the host on its own line, with no dot", async () => {
  await setup();
  drive();
  showTabs([tab("a", { title: "A very long page title" }), tab("b")], "b");
  act(() => (document.activeElement as HTMLElement).blur());
  await userEvent.hover(within(tabList()).getByRole("button", { name: /^A very long page title/ }));
  const tip = await screen.findByRole("tooltip");
  // Two lines: the title and the host are separate blocks (the tooltip's accessible copy repeats them).
  const lines = [...document.querySelectorAll("[data-slot=tooltip-content] div > span")].map(
    (l) => l.textContent,
  );
  expect(lines.slice(0, 2)).toEqual(["A very long page title", "example.com"]);
  expect(tip).not.toHaveTextContent("·");
  expect(tip).not.toHaveTextContent("closes the tab");
});

test("keyboard focus adds a third tooltip line: Del closes the tab", async () => {
  await setup();
  drive();
  showTabs([tab("a", { title: "First" }), tab("b")], "a");
  act(() => (document.activeElement as HTMLElement).blur());
  await userEvent.tab();
  const tip = await screen.findByRole("tooltip");
  expect(tip).toHaveTextContent("Firstexample.comDelcloses the tab");
});

test("every driver tab button announces the Delete shortcut; the × stays out of the tab order", async () => {
  await setup();
  drive();
  showTabs([tab("a"), tab("b")], "a");
  for (const b of within(tabList()).getAllByRole("button", { name: /^Tab / }))
    expect(b).toHaveAttribute("aria-keyshortcuts", "Delete");
  for (const b of within(tabList()).getAllByRole("button", { name: /^Close tab/ }))
    expect(b).toHaveAttribute("tabindex", "-1");
});

// --- The phone (browser spec §8.4) ---

test("on a phone the driver's '3 tabs' opens the Tabs drawer: a row activates and closes it, × keeps it open", async () => {
  fakeMatchMedia.install(true);
  await setup();
  drive();
  showTabs([tab("a"), tab("b"), tab("c")], "a");
  expect(screen.queryByRole("list", { name: "Dev's tabs" })).toBeNull();
  const count = screen.getByRole("button", { name: "3 tabs" });
  expect(count).toHaveTextContent(/^3$/);
  expect(count).toHaveAttribute("aria-haspopup", "dialog");
  await userEvent.click(count);
  const drawer = await screen.findByRole("dialog", { name: "Tabs" });
  const rows = within(drawer).getAllByRole("button", { name: /^Tab / });
  expect(rows.map((r) => r.getAttribute("aria-current"))).toEqual(["true", null, null]);
  await userEvent.click(within(drawer).getByRole("button", { name: "Close tab: Tab c" }));
  expect(sent()).toEqual([{ type: "tab_close", id: "c" }]);
  expect(drawer).toHaveAttribute("data-state", "open");
  await userEvent.click(within(drawer).getByRole("button", { name: /^Tab b/ }));
  expect(sent().at(-1)).toEqual({ type: "tab_activate", id: "b" });
  expect(drawer).toHaveAttribute("data-state", "closed");
  endAnimation(drawer);
  expect(screen.queryByRole("dialog")).toBeNull();
});

test("on a phone the drawer's only tab has no ×", async () => {
  fakeMatchMedia.install(true);
  await setup();
  drive();
  showTabs([tab("a"), tab("b")], "a");
  await userEvent.click(screen.getByRole("button", { name: "2 tabs" }));
  const drawer = await screen.findByRole("dialog", { name: "Tabs" });
  showTabs([tab("a")], "a");
  expect(within(drawer).queryByRole("button", { name: /^Close tab/ })).toBeNull();
});

test("on a phone a viewer's tab count is text, and one tab shows no count", async () => {
  fakeMatchMedia.install(true);
  await setup();
  showTabs([tab("a"), tab("b"), tab("c")]);
  expect(screen.getByText("3 tabs")).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "3 tabs" })).toBeNull();
  showTabs([tab("a")]);
  expect(screen.queryByText(/\d tabs?$/)).toBeNull();
});

test("on a phone the drawer ends with '+N more', and the count includes them", async () => {
  fakeMatchMedia.install(true);
  await setup();
  drive();
  showTabs([tab("a"), tab("b")], "a", 7);
  await userEvent.click(screen.getByRole("button", { name: "9 tabs" }));
  const drawer = await screen.findByRole("dialog", { name: "Tabs" });
  expect(within(drawer).getAllByRole("listitem").at(-1)).toHaveTextContent("+7 more");
});

test("on a phone the drawer's list is frozen while the pointer is over it", async () => {
  fakeMatchMedia.install(true);
  await setup();
  drive();
  showTabs([tab("a"), tab("b")], "a");
  await userEvent.click(screen.getByRole("button", { name: "2 tabs" }));
  const drawer = await screen.findByRole("dialog", { name: "Tabs" });
  const list = within(drawer).getByRole("list");
  const rows = () =>
    within(list)
      .getAllByRole("button")
      .filter((b) => !b.getAttribute("aria-label")?.startsWith("Close tab"))
      .map((b) => b.textContent);
  fireEvent.pointerEnter(list);
  showTabs([tab("a"), tab("x"), tab("b")], "a");
  expect(rows()).toEqual(["Tab aexample.com", "Tab bexample.com", "Tab xexample.com"]);
  fireEvent.pointerLeave(list);
  expect(rows()).toEqual(["Tab aexample.com", "Tab xexample.com", "Tab bexample.com"]);
});
