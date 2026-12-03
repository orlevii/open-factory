import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { TooltipProvider } from "@/components/ui/tooltip";
import { type Session, sessionQueryOptions } from "@/lib/session";
import { Viewport } from "./index";
import { FakeWs, frameMessage, lastWs, stubViewportGlobals } from "./testing/fake-ws";

const agent = { ref: "agent-1", name: "Dev" };
const me = { ref: "me", name: "Or Levi" };
const ada = { ref: "ada", name: "Ada Lovelace" };
/** A local wall-clock time today, as the server sends it (ISO). */
const at = (h: number, m: number) => {
  const d = new Date();
  d.setHours(h, m, 0, 0);
  return d.toISOString();
};
const ago = (ms: number) => new Date(Date.now() - ms).toISOString();

function setup(parts: ReactNode) {
  const qc = new QueryClient();
  const session: Session = {
    user: { id: "u1", name: me.name, handle: "or", email: "or@example.com", ref: me.ref },
  };
  qc.setQueryData(sessionQueryOptions.queryKey, session);
  const view = render(
    <QueryClientProvider client={qc}>
      <TooltipProvider>
        <Viewport.Provider agent={agent} available browserView>
          {parts}
        </Viewport.Provider>
      </TooltipProvider>
    </QueryClientProvider>,
  );
  act(() => lastWs().open());
  return view;
}
const serve = (m: unknown) => act(() => lastWs().serve(m));
const control = (o: object) => serve({ type: "control", viewers: { count: 0, names: [] }, ...o });
const sent = () => lastWs().sent.filter((m) => m.type !== "ack");
const strip = () => screen.getByRole("region", { name: "Browser control" });

beforeEach(() => stubViewportGlobals());
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

test.each([
  {
    state: "watching",
    control: { phase: "watching", driver: null, you: "viewer" },
    text: "Live",
    button: "Take over",
    enabled: true,
    sends: { type: "take_over" },
  },
  {
    state: "another person drives (settled duration, Take over held)",
    control: {
      phase: "driving",
      driver: { ...ada, since: ago(6 * 60_000 + 5_000) },
      you: "viewer",
    },
    text: "Ada Lovelace has the browser · 6 min",
    button: "Take over",
    enabled: false,
  },
  {
    state: "another person is taking over",
    control: { phase: "pausing", driver: { ...ada, since: ago(1_000) }, you: "viewer" },
    text: "Ada Lovelace is taking over · pausing Dev…",
    button: "Take over",
    enabled: false,
  },
  {
    state: "you drive in another window",
    control: { phase: "driving", driver: { ...me, since: ago(60_000) }, you: "viewer" },
    text: "You have the browser in another window",
    button: "Drive here",
    enabled: true,
    sends: { type: "take_over" },
  },
  {
    state: "pausing (the reason, Cancel)",
    control: {
      phase: "pausing",
      driver: { ...me, since: ago(1_000) },
      you: "driver",
      pausingFor: "turn",
    },
    text: "Pausing Dev… stopping its turn",
    button: "Cancel",
    enabled: true,
    sends: { type: "hand_back" },
  },
  {
    state: "driving",
    control: { phase: "driving", driver: { ...me, since: ago(1_000) }, you: "driver" },
    text: "Dev is paused while you have the browser. Messages to it wait until you hand back.",
    button: "Hand back",
    enabled: true,
  },
  {
    state: "grace, seen by a viewer (a clock time)",
    control: {
      phase: "grace",
      driver: { ...ada, since: ago(60_000) },
      you: "viewer",
      graceUntil: at(14, 34),
    },
    text: "Ada Lovelace's connection dropped. Handing back at 14:34 unless they return.",
    button: "Take over",
    enabled: false,
  },
])("$state: the strip shows its text and its $button", (c) => {
  setup(<Viewport.Strip />);
  serve({ type: "source", connected: true });
  control(c.control);
  expect(within(strip()).getByText(c.text)).toBeInTheDocument();
  const button = within(strip()).getByRole("button", { name: c.button });
  if (!c.enabled) {
    expect(button).toBeDisabled();
    return;
  }
  expect(button).toBeEnabled();
  if (!c.sends) return;
  fireEvent.click(button);
  expect(sent()).toEqual([c.sends]);
});

test.each([
  ["turn", "stopping its turn"],
  ["compaction", "waiting for its compaction to finish"],
  ["start", "waiting for it to start"],
  ["stop", "waiting for it to stop"],
  ["tasks", "waiting for its background work to end"],
])("pausing for %s says %s", (pausingFor, reason) => {
  setup(<Viewport.Strip />);
  control({ phase: "pausing", driver: { ...me, since: ago(1_000) }, you: "driver", pausingFor });
  expect(within(strip()).getByText(`Pausing Dev… ${reason}`)).toBeInTheDocument();
});

test("the pausing line shows the elapsed time only after 10 s", () => {
  vi.useFakeTimers({ toFake: ["Date", "setInterval", "clearInterval"] });
  setup(<Viewport.Strip />);
  control({
    phase: "pausing",
    driver: { ...me, since: ago(0) },
    you: "driver",
    pausingFor: "turn",
  });
  expect(within(strip()).queryByText(/· \d+s$/)).toBeNull();
  act(() => vi.advanceTimersByTime(12_000));
  expect(within(strip()).getByText("Pausing Dev… stopping its turn · 12s")).toBeInTheDocument();
});

test("Hand back opens the inline note and Enter sends hand_back with the note", async () => {
  setup(<Viewport.Strip />);
  control({ phase: "driving", driver: { ...me, since: ago(1_000) }, you: "driver" });
  await userEvent.click(within(strip()).getByRole("button", { name: "Hand back" }));
  const note = within(strip()).getByRole("textbox", { name: "Note for Dev (optional)" });
  expect(note).toHaveFocus();
  expect(note).toHaveAttribute("maxlength", "500");
  expect(within(strip()).getByText("Dev reads this note.")).toBeInTheDocument();
  await userEvent.type(note, "Logged in{Enter}");
  expect(sent()).toEqual([{ type: "hand_back", note: "Logged in" }]);
});

test("Esc closes the inline note without handing back", async () => {
  setup(<Viewport.Strip />);
  control({ phase: "driving", driver: { ...me, since: ago(1_000) }, you: "driver" });
  await userEvent.click(within(strip()).getByRole("button", { name: "Hand back" }));
  await userEvent.keyboard("{Escape}");
  expect(within(strip()).queryByRole("textbox")).toBeNull();
  expect(within(strip()).getByRole("button", { name: "Hand back" })).toBeInTheDocument();
  expect(sent()).toEqual([]);
});

test("the countdown shows Keep the browser, which sends keepalive", () => {
  vi.useFakeTimers({ toFake: ["Date", "setInterval", "clearInterval"] });
  setup(<Viewport.Strip />);
  control({
    phase: "driving",
    driver: { ...me, since: ago(9 * 60_000) },
    you: "driver",
    idleAt: new Date(Date.now() + 59_000).toISOString(),
  });
  expect(within(strip()).getByText("Handing back in 0:59 without input")).toBeInTheDocument();
  expect(screen.getByText("Handing back in 1 minute without input")).toBeInTheDocument();
  act(() => vi.advanceTimersByTime(1_000));
  expect(within(strip()).getByText("Handing back in 0:58 without input")).toBeInTheDocument();
  fireEvent.click(within(strip()).getByRole("button", { name: "Keep the browser" }));
  expect(sent()).toEqual([{ type: "keepalive" }]);
});

test("the driver sees how many others watch; nothing at 0", () => {
  setup(<Viewport.Strip />);
  control({ phase: "driving", driver: { ...me, since: ago(1_000) }, you: "driver" });
  expect(within(strip()).queryByText(/watching$/)).toBeNull();
  control({
    phase: "driving",
    driver: { ...me, since: ago(1_000) },
    you: "driver",
    viewers: { count: 1, names: ["Ada Lovelace"] },
  });
  expect(within(strip()).getByText("1 other watching")).toBeInTheDocument();
  control({
    phase: "driving",
    driver: { ...me, since: ago(1_000) },
    you: "driver",
    viewers: { count: 2, names: ["Ada Lovelace", "Grace Hopper"] },
  });
  expect(within(strip()).getByText("2 others watching")).toBeInTheDocument();
});

test.each([
  ["an IDN host shows as punycode", "https://shop.bücher.de/a", "xn--bcher-kva.de"],
  ["the registrable domain is the last two labels", "https://docs.github.com/x", "github.com"],
  ["a two-part public suffix takes three labels", "https://www.bbc.co.uk/news", "bbc.co.uk"],
])("%s", (_name, url, registrable) => {
  setup(<Viewport.PageLine />);
  serve({ type: "page", url, title: "A page" });
  expect(screen.getByText(registrable)).toBeInTheDocument();
  expect(screen.queryByText(/bücher/)).toBeNull();
});

test("the page line marks http as Not secure and shows the title as text, never a link", () => {
  setup(<Viewport.PageLine />);
  serve({ type: "page", url: "http://example.com/login", title: "<b>Sign in</b>" });
  expect(screen.getByText("Not secure")).toBeInTheDocument();
  expect(screen.getAllByText("<b>Sign in</b>").length).toBeGreaterThan(0);
  expect(screen.queryByRole("link")).toBeNull();
});

test.each([
  {
    source: "connecting",
    to: () => {},
    line: "Connecting…",
    retry: false,
  },
  {
    source: "reconnecting",
    to: () => act(() => lastWs().drop()),
    line: "Reconnecting…",
    retry: false,
  },
  {
    source: "stopped",
    to: async () => {
      serve(frameMessage(1));
      await act(async () => {});
      serve({ type: "source", connected: false });
    },
    line: "The browser stopped",
    retry: true,
  },
  {
    source: "unreachable",
    to: () => serve({ type: "source", connected: false }),
    line: "Can't reach the browser",
    retry: true,
  },
])("source $source: the frame reads $line", async (c) => {
  setup(<Viewport.Frame />);
  await c.to();
  expect(screen.getByText(c.line)).toBeInTheDocument();
  const retry = screen.queryByRole("button", { name: "Retry" });
  if (!c.retry) {
    expect(retry).toBeNull();
    return;
  }
  expect(screen.getByText("It comes back when Dev opens its browser again")).toBeInTheDocument();
  const before = FakeWs.instances.length;
  fireEvent.click(retry as HTMLElement);
  expect(FakeWs.instances.length).toBe(before + 1);
});
