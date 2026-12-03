import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { TooltipProvider } from "@/components/ui/tooltip";
import { applyStatusFrames } from "@/features/agents/status-frames";
import { agentDetailQueryOptions } from "@/features/session/api";
import { type Session, sessionQueryOptions } from "@/lib/session";
import { endAnimation } from "@/test/end-animation";
import { Viewport } from "./index";
import { stripVariant } from "./strip";
import { StripGrace } from "./strip-states";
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

type LiveTask = { taskId: string; kind: string; description: string; startedAt: string };
const LIVE: LiveTask[] = [
  { taskId: "t1", kind: "shell", description: "pnpm dev", startedAt: ago(60_000) },
  { taskId: "t2", kind: "agent", description: "Review the diff", startedAt: ago(60_000) },
];

let qc: QueryClient;
/** The agent's live summary as the agent layout fetched it: its non-ambient background tasks. */
const setLiveTasks = (tasks: LiveTask[]) =>
  qc.setQueryData(agentDetailQueryOptions(agent.ref).queryKey, {
    agent: { ref: agent.ref, background: { tasks, crons: 0 } },
  } as never);
/** The summary changes; React Query tells its observers on the next tick. */
const liveTasks = (tasks: LiveTask[]) =>
  act(async () => {
    setLiveTasks(tasks);
    await new Promise((r) => setTimeout(r, 0));
  });

function setup(parts: ReactNode, tasks?: LiveTask[]) {
  qc = new QueryClient();
  const session: Session = {
    user: { id: "u1", name: me.name, handle: "or", email: "or@example.com", ref: me.ref },
  };
  qc.setQueryData(sessionQueryOptions.queryKey, session);
  if (tasks) setLiveTasks(tasks);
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
/** The strip's buttons, by name, in order. */
const buttons = () =>
  within(strip())
    .queryAllByRole("button")
    .map((b) => b.textContent);
/** The strip's notice line: its last live region. */
const notice = () => within(strip()).getAllByRole("status").at(-1) as HTMLElement;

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
    sends: { type: "take_over", device: expect.any(String) },
    buttons: ["Take over"],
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
    buttons: ["Take over"],
  },
  {
    state: "another person is taking over",
    control: { phase: "pausing", driver: { ...ada, since: ago(1_000) }, you: "viewer" },
    text: "Ada Lovelace is taking over · pausing Dev…",
    button: "Take over",
    enabled: false,
    buttons: ["Take over"],
  },
  {
    state: "you drive in another window",
    control: { phase: "driving", driver: { ...me, since: ago(60_000) }, you: "viewer" },
    text: "You have the browser in another window",
    button: "Drive here",
    enabled: true,
    sends: { type: "take_over", device: expect.any(String) },
    buttons: ["Drive here"],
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
    buttons: ["Cancel"],
  },
  {
    state: "driving",
    control: { phase: "driving", driver: { ...me, since: ago(1_000) }, you: "driver" },
    text: "Dev is paused while you have the browser. Messages to it wait until you hand back.",
    button: "Hand back",
    enabled: true,
    buttons: ["Hand back"],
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
    buttons: ["Take over"],
  },
])("$state: the strip shows its text and only its $button", (c) => {
  setup(<Viewport.Strip />);
  serve({ type: "source", connected: true });
  control(c.control);
  expect(within(strip()).getByText(c.text)).toBeInTheDocument();
  expect(buttons()).toEqual(c.buttons);
  const button = within(strip()).getByRole("button", { name: c.button });
  if (!c.enabled) {
    // Held, not native-disabled: focusable, the line says why, and pressing it sends nothing.
    expect(button).toHaveAttribute("aria-disabled", "true");
    expect(button).toBeEnabled();
    expect(button).toHaveAccessibleDescription(c.text);
    fireEvent.click(button);
    expect(sent()).toEqual([]);
    return;
  }
  expect(button).not.toHaveAttribute("aria-disabled");
  if (!c.sends) return;
  fireEvent.click(button);
  expect(sent()).toEqual([c.sends]);
});

test.each([
  ["turn", "stopping its turn"],
  ["compaction", "waiting for its compaction to finish"],
  ["start", "waiting for it to start"],
  ["stop", "waiting for it to stop"],
  ["tasks", "its background work is still running"],
])("pausing for %s says %s", (pausingFor, reason) => {
  setup(<Viewport.Strip />);
  control({ phase: "pausing", driver: { ...me, since: ago(1_000) }, you: "driver", pausingFor });
  expect(within(strip()).getByText(`Pausing Dev… ${reason}`)).toBeInTheDocument();
  expect(buttons()).toEqual(["Cancel"]);
});

test("viewers see the background-work line with no buttons", () => {
  setup(<Viewport.Strip />, LIVE);
  control({
    phase: "pausing",
    driver: { ...ada, since: ago(1_000) },
    you: "viewer",
    pausingFor: "tasks",
  });
  expect(
    within(strip()).getByText(
      "Ada Lovelace is taking over · Dev's background work is still running",
    ),
  ).toBeInTheDocument();
  expect(buttons()).toEqual([]);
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
  expect(within(strip()).getByText("Pausing Dev… stopping its turn")).toBeInTheDocument();
  act(() => vi.advanceTimersByTime(9_000));
  expect(within(strip()).getByText("Pausing Dev… stopping its turn")).toBeInTheDocument();
  act(() => vi.advanceTimersByTime(3_000));
  expect(within(strip()).getByText("Pausing Dev… stopping its turn · 0:12")).toBeInTheDocument();
});

test("waiting on background work, the driver's line counts in m:ss", () => {
  vi.useFakeTimers({ toFake: ["Date", "setInterval", "clearInterval"] });
  setup(<Viewport.Strip />);
  control({
    phase: "pausing",
    driver: { ...me, since: ago(0) },
    you: "driver",
    pausingFor: "tasks",
  });
  act(() => vi.advanceTimersByTime(42_000));
  expect(
    within(strip()).getByText("Pausing Dev… its background work is still running · 0:42"),
  ).toBeInTheDocument();
  act(() => vi.advanceTimersByTime(23_000));
  expect(
    within(strip()).getByText("Pausing Dev… its background work is still running · 1:05"),
  ).toBeInTheDocument();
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

test("after the note is sent, focus goes to the frame, not the vanishing Hand back", async () => {
  setup(
    <>
      <Viewport.Strip />
      <Viewport.Frame />
    </>,
  );
  control({ phase: "driving", driver: { ...me, since: ago(1_000) }, you: "driver" });
  await userEvent.click(within(strip()).getByRole("button", { name: "Hand back" }));
  await userEvent.keyboard("{Enter}");
  expect(sent()).toEqual([{ type: "hand_back" }]);
  // Still the driven frame until the relay's control arrives.
  expect(screen.getByRole("application", { name: "Dev's browser" })).toHaveFocus();
});

test("when the drive ends the frame leaves the tab order and its focus moves to Take over", async () => {
  setup(
    <>
      <Viewport.Strip />
      <Viewport.Frame />
    </>,
  );
  serve({ type: "source", connected: true });
  control({ phase: "driving", driver: { ...me, since: ago(1_000) }, you: "driver" });
  const frame = screen.getByRole("application", { name: "Dev's browser" });
  expect(frame).toHaveAttribute("tabindex", "0");
  act(() => frame.focus());
  control({ phase: "watching", driver: null, you: "viewer" });
  const box = screen.getByRole("group", { name: "Dev's browser" });
  expect(box).toHaveAttribute("tabindex", "-1");
  expect(within(strip()).getByRole("button", { name: "Take over" })).toHaveFocus();
});

test("the source dropping while the frame has focus takes it out of the tab order and moves focus to Hand back; its return leaves focus alone", () => {
  setup(
    <>
      <Viewport.Strip />
      <Viewport.Frame />
    </>,
  );
  serve({ type: "source", connected: true });
  control({ phase: "driving", driver: { ...me, since: ago(1_000) }, you: "driver" });
  const frame = screen.getByRole("application", { name: "Dev's browser" });
  act(() => frame.focus());
  serve({ type: "source", connected: false, reason: "stopped" });
  const box = screen.getByRole("application", { name: "Dev's browser" });
  expect(box).toHaveAttribute("tabindex", "-1");
  const handBack = within(strip()).getByRole("button", { name: "Hand back" });
  expect(handBack).toHaveFocus();
  serve({ type: "source", connected: true });
  expect(screen.getByRole("application", { name: "Dev's browser" })).toHaveAttribute(
    "tabindex",
    "0",
  );
  expect(handBack).toHaveFocus();
});

test("the frame's non-live title has status semantics", () => {
  setup(<Viewport.Frame />);
  serve({ type: "source", connected: false, reason: "stopped" });
  expect(screen.getByRole("status")).toHaveTextContent("The browser stopped");
});

test("the driver's grace keeps the frame focusable and focused", () => {
  setup(
    <>
      <Viewport.Strip />
      <Viewport.Frame />
    </>,
  );
  serve({ type: "source", connected: true });
  control({ phase: "driving", driver: { ...me, since: ago(1_000) }, you: "driver" });
  const frame = screen.getByRole("application", { name: "Dev's browser" });
  act(() => frame.focus());
  control({ phase: "grace", driver: { ...me, since: ago(1_000) }, you: "driver" });
  const box = screen.getByRole("group", { name: "Dev's browser" });
  expect(box).toHaveAttribute("tabindex", "0");
  expect(box).toHaveFocus();
});

test("a watcher's frame is out of the tab order", () => {
  setup(<Viewport.Frame />);
  serve({ type: "source", connected: true });
  control({ phase: "watching", driver: null, you: "viewer" });
  expect(screen.getByRole("group", { name: "Dev's browser" })).toHaveAttribute("tabindex", "-1");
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
  vi.useFakeTimers({
    toFake: ["Date", "setInterval", "clearInterval", "setTimeout", "clearTimeout"],
  });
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
  expect(buttons()).toEqual(["Keep the browser", "Hand back"]);
  fireEvent.click(within(strip()).getByRole("button", { name: "Keep the browser" }));
  expect(sent()).toEqual([{ type: "keepalive" }]);
});

test("no countdown before the last 60 s; then it shows and is announced", () => {
  vi.useFakeTimers({
    toFake: ["Date", "setInterval", "clearInterval", "setTimeout", "clearTimeout"],
  });
  setup(<Viewport.Strip />);
  control({
    phase: "driving",
    driver: { ...me, since: ago(9 * 60_000) },
    you: "driver",
    idleAt: new Date(Date.now() + 90_000).toISOString(),
  });
  expect(within(strip()).queryByText(/Handing back in/)).toBeNull();
  expect(within(strip()).queryByRole("button", { name: "Keep the browser" })).toBeNull();
  act(() => vi.advanceTimersByTime(29_000));
  expect(within(strip()).queryByText(/Handing back in/)).toBeNull();
  act(() => vi.advanceTimersByTime(1_000));
  expect(within(strip()).getByText("Handing back in 1:00 without input")).toBeInTheDocument();
  expect(screen.getByText("Handing back in 1 minute without input")).toBeInTheDocument();
});

test("a countdown that arrives inside the last minute fills an empty live region", () => {
  setup(<Viewport.Strip />);
  control({ phase: "driving", driver: { ...me, since: ago(9 * 60_000) }, you: "driver" });
  control({
    phase: "driving",
    driver: { ...me, since: ago(9 * 60_000) },
    you: "driver",
    idleAt: new Date(Date.now() + 30_000).toISOString(),
  });
  expect(screen.getByText("Handing back in 1 minute without input")).toHaveAttribute(
    "role",
    "status",
  );
});

test("a dropped drive is the driver's grace: no clock time until the server sends one", () => {
  setup(<Viewport.Strip />);
  control({ phase: "driving", driver: { ...me, since: ago(60_000) }, you: "driver" });
  act(() => lastWs().drop());
  expect(within(strip()).getByText("Connection lost. Reconnecting…")).toBeInTheDocument();
  expect(within(strip()).queryByText(/until/)).toBeNull();
  expect(buttons()).toEqual([]);
});

test("the driver's grace shows the server's clock time once it has one", () => {
  expect(
    stripVariant(
      {
        phase: "grace",
        you: "viewer",
        wasDriving: true,
        driver: { ...me, since: ago(60_000) },
        graceUntil: at(14, 34),
      },
      me.ref,
      false,
    ),
  ).toEqual({ kind: "grace", holder: "you", until: at(14, 34) });
  render(<StripGrace holder="you" until={at(14, 34)} />);
  expect(
    screen.getByText("Connection lost. Reconnecting… You keep the browser until 14:34."),
  ).toBeInTheDocument();
});

test("a viewer window of the driver's own person whose socket drops does not claim the grace", () => {
  setup(<Viewport.Strip />);
  control({ phase: "driving", driver: { ...me, since: ago(60_000) }, you: "viewer" });
  act(() => lastWs().drop());
  expect(within(strip()).queryByText(/Connection lost/)).toBeNull();
  expect(within(strip()).getByText("You have the browser in another window")).toBeInTheDocument();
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
  serve({ type: "source", connected: true });
  serve({ type: "page", url, title: "A page" });
  expect(screen.getByText(registrable)).toBeInTheDocument();
  expect(screen.queryByText(/bücher/)).toBeNull();
});

test("a trailing dot names the root, not a label: the registrable domain is still evil.com", () => {
  setup(<Viewport.PageLine />);
  serve({ type: "source", connected: true });
  serve({ type: "page", url: "https://paypal.com.evil.com./login", title: "" });
  expect(screen.getByText("evil.com")).toBeInTheDocument();
  expect(screen.getByText("paypal.com.")).toBeInTheDocument();
});

test.each([
  ["a bare host with a port", "localhost:3000"],
  ["an https URL with a port", "https://x.test:8443/a"],
  ["an unparseable URL", "not a url:9999"],
])("the port never shows: %s", (_name, url) => {
  const { container } = setup(<Viewport.PageLine />);
  serve({ type: "source", connected: true });
  serve({ type: "page", url, title: "" });
  expect(container).not.toHaveTextContent(/3000|8443|9999/);
});

test("the title's tooltip opens from the keyboard, and the frame's name shows its controls", async () => {
  setup(
    <>
      <Viewport.PageLine />
      <Viewport.Frame />
    </>,
  );
  serve({ type: "source", connected: true });
  const title = `Sign in\u202Egnp.exe${"x".repeat(200)}`;
  serve({ type: "page", url: "https://example.com/", title });
  await userEvent.tab();
  expect(document.activeElement).toHaveTextContent(/^Sign in⟨U\+202E⟩gnp\.exe/);
  const label = screen.getByRole("img").getAttribute("aria-label") ?? "";
  expect(label).toMatch(/^Live view of Dev's browser: Sign in⟨U\+202E⟩gnp\.exex+…$/);
  expect(label).not.toContain("\u202E");
  expect(label.length).toBeLessThan(200);
});

test("the page line marks http as Not secure and shows the title as text, never a link", () => {
  setup(<Viewport.PageLine />);
  serve({ type: "source", connected: true });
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
  {
    source: "unreachable (the server's reason, after frames)",
    to: async () => {
      serve(frameMessage(1));
      await act(async () => {});
      serve({ type: "source", connected: false, reason: "unreachable" });
    },
    line: "Can't reach the browser",
    retry: true,
  },
  {
    source: "stopped (the server's reason, before any frame)",
    to: () => serve({ type: "source", connected: false, reason: "stopped" }),
    line: "The browser stopped",
    retry: true,
  },
  {
    // A Docker agent with no container running: a Retry couldn't wake it (watching never starts one), and its
    // re-registration on the next wake reconnects the viewer by itself.
    source: "hibernated",
    to: () => serve({ type: "source", connected: false, reason: "hibernated" }),
    line: "Dev is hibernated; its browser stopped with it.",
    retry: false,
    hint: "It comes back when Dev wakes up",
  },
])(
  "source $source: the frame reads $line",
  async (c: { to(): unknown; line: string; retry: boolean; hint?: string }) => {
    setup(<Viewport.Frame />);
    await c.to();
    expect(screen.getByText(c.line)).toBeInTheDocument();
    const retry = screen.queryByRole("button", { name: "Retry" });
    if (!c.retry) {
      expect(retry).toBeNull();
      if (c.hint) {
        expect(screen.getByText(c.hint)).toBeInTheDocument();
        expect(screen.getAllByText(/It comes back when/)).toHaveLength(1);
      } else expect(screen.queryByText(/It comes back when/)).toBeNull();
      return;
    }
    expect(screen.getByText("It comes back when Dev opens its browser again")).toBeInTheDocument();
    const before = FakeWs.instances.length;
    fireEvent.click(retry as HTMLElement);
    expect(FakeWs.instances.length).toBe(before + 1);
  },
);

test.each([
  {
    source: "stopped",
    reason: "stopped",
    line: "The browser stopped",
    hint: "Hand back so Dev can reopen it",
    retry: true,
  },
  {
    source: "hibernated",
    reason: "hibernated",
    line: "Dev is hibernated; its browser stopped with it.",
    hint: "Hand back so Dev can reopen it when it wakes up",
    retry: false,
  },
])("driving with the source $source: $hint, and Retry only when it can help", (c) => {
  setup(<Viewport.Frame />);
  serve({ type: "source", connected: true });
  control({ phase: "driving", driver: { ...me, since: ago(1_000) }, you: "driver" });
  serve({ type: "source", connected: false, reason: c.reason });
  expect(screen.getByText(c.line)).toBeInTheDocument();
  expect(screen.getByText(c.hint)).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Retry" }) !== null).toBe(c.retry);
});

test.each([
  { reason: "stopped", line: "The browser stopped" },
  { reason: "unreachable", line: "Can't reach the browser" },
  { reason: "hibernated", line: "Dev is hibernated; its browser stopped with it." },
])("source $reason: the frame's title is in ink and its hint muted", ({ reason, line }) => {
  setup(<Viewport.Frame />);
  serve({ type: "source", connected: false, reason });
  const title = screen.getByText(line);
  expect(title).toHaveClass("text-foreground");
  const hint = screen.getByText(/^(It comes back when|Hand back so)/);
  expect(hint).toHaveClass("text-muted-foreground");
  expect(hint).not.toHaveClass("text-foreground");
});

test("the driven frame's focus ring goes when the source drops, and comes back with it", () => {
  setup(<Viewport.Frame />);
  serve({ type: "source", connected: true });
  control({ phase: "driving", driver: { ...me, since: ago(1_000) }, you: "driver" });
  const frame = screen.getByRole("application", { name: "Dev's browser" });
  expect(frame).toHaveClass("focus:outline-ring");
  serve({ type: "source", connected: false, reason: "hibernated" });
  expect(frame).not.toHaveClass("focus:outline-ring");
  expect(frame.className).not.toMatch(/signal|ring/);
  serve({ type: "source", connected: true });
  expect(frame).toHaveClass("focus:outline-ring");
});

test("Connecting… gets its spinner only after 200 ms (spec §8.2)", async () => {
  vi.useFakeTimers();
  setup(<Viewport.Frame />);
  const frame = screen.getByRole("group", { name: "Dev's browser" });
  const spinner = () => frame.querySelector("[data-connecting] svg");
  expect(within(frame).getByText("Connecting…")).toBeInTheDocument();
  expect(spinner()).toBeNull();
  act(() => vi.advanceTimersByTime(199));
  expect(spinner()).toBeNull();
  act(() => vi.advanceTimersByTime(1));
  expect(spinner()).not.toBeNull();
  // The first frame replaces the line and its spinner.
  serve(frameMessage(1));
  await act(async () => {});
  expect(within(frame).queryByText("Connecting…")).toBeNull();
});

const holding = { phase: "driving", driver: { ...ada, since: ago(60_000) }, you: "viewer" };
const stopFailed = (background: object[]) => ({ type: "refused", code: "stop_failed", background });
test.each([
  {
    name: "driver_present names who has the browser",
    before: holding,
    msg: { type: "refused", code: "driver_present" },
    line: "Ada Lovelace took the browser first.",
  },
  {
    name: "stop_failed lists the tasks that didn't stop",
    msg: stopFailed([
      { taskId: "t1", kind: "shell", description: "npm run dev" },
      { taskId: "t2", kind: "shell", description: "tail -f log" },
    ]),
    line: "Couldn't stop “npm run dev” and “tail -f log”",
    alert: true,
  },
  {
    name: "stop_failed without a list says its background tasks",
    msg: stopFailed([]),
    line: "Couldn't stop its background tasks",
    alert: true,
  },
  {
    name: "stop_failed with one task quotes it",
    msg: stopFailed([
      { taskId: "t1", kind: "shell", description: "Run delayed echo in background" },
    ]),
    line: "Couldn't stop “Run delayed echo in background”",
    alert: true,
  },
  {
    name: "stop_failed with three tasks joins them with commas and and",
    msg: stopFailed([
      { taskId: "t1", kind: "shell", description: "a" },
      { taskId: "t2", kind: "shell", description: "b" },
      { taskId: "t3", kind: "shell", description: "c" },
    ]),
    line: "Couldn't stop “a”, “b” and “c”",
    alert: true,
  },
  {
    name: "agent_ended",
    msg: { type: "refused", code: "agent_ended" },
    line: "Dev has ended, so its browser can't be taken over.",
  },
  {
    name: "error not_driver",
    msg: { type: "error", code: "not_driver" },
    line: "You don't have the browser any more.",
  },
  {
    name: "error pausing",
    msg: { type: "error", code: "pausing" },
    line: "Dev isn't paused yet, so that input wasn't sent.",
  },
  {
    name: "a hand-back",
    before: holding,
    msg: { type: "handed_back", by: "<@ada>", reason: "handed_back" },
    line: "Handed back · 14:32",
  },
  {
    name: "an idle hand-back",
    before: holding,
    msg: { type: "handed_back", by: "factory", reason: "idle" },
    line: "Handed back: no input for 10 minutes",
  },
  {
    name: "another person's dropped connection",
    before: holding,
    msg: { type: "handed_back", by: "factory", reason: "disconnected" },
    line: "Handed back: their connection dropped",
  },
  {
    name: "your own dropped connection",
    before: { phase: "grace", driver: { ...me, since: ago(60_000) }, you: "viewer" },
    msg: { type: "handed_back", by: "factory", reason: "disconnected" },
    line: "Handed back: your connection dropped",
  },
  {
    name: "a factory restart",
    before: holding,
    msg: { type: "handed_back", by: "factory", reason: "server_restart" },
    line: "Handed back: the factory restarted",
  },
  {
    name: "the agent ending",
    before: holding,
    msg: { type: "handed_back", by: "<@ada>", reason: "agent_ended" },
    line: "Handed back: Dev ended",
  },
])("the strip says it inline: $name", (c) => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(at(14, 32)));
  setup(<Viewport.Strip />);
  if (c.before) control(c.before);
  expect(notice()).toHaveTextContent(/^$/);
  serve(c.msg);
  expect(notice().textContent).toBe(c.line);
  // Only a failure the person can act on carries the alert icon; an outcome (why the drive ended, a race
  // lost) is a plain line.
  expect(notice().querySelector("svg") !== null).toBe(c.alert === true);
});

test("a cancel and a bad_message say nothing", () => {
  setup(<Viewport.Strip />);
  control({ phase: "pausing", driver: { ...me, since: ago(1_000) }, you: "driver" });
  serve({ type: "handed_back", by: "<@me>", reason: "cancelled" });
  serve({ type: "error", code: "bad_message" });
  expect(notice()).toHaveTextContent(/^$/);
});

test("Handed back shows for about 4 s, then the strip is watching", () => {
  vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
  vi.setSystemTime(new Date(at(14, 32)));
  setup(<Viewport.Strip />);
  control({ phase: "driving", driver: { ...me, since: ago(60_000) }, you: "driver" });
  serve({ type: "handed_back", by: "<@me>", reason: "handed_back" });
  control({ phase: "watching", driver: null, you: "viewer" });
  expect(notice()).toHaveTextContent("Handed back · 14:32");
  expect(buttons()).toEqual(["Take over"]);
  act(() => vi.advanceTimersByTime(3_900));
  expect(notice()).toHaveTextContent("Handed back · 14:32");
  act(() => vi.advanceTimersByTime(200));
  expect(notice()).toHaveTextContent(/^$/);
});

test("the old window of a Drive here says Moved to another window, then shows its state", () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(at(14, 32)));
  setup(<Viewport.Strip />);
  control({ phase: "driving", driver: { ...me, since: ago(60_000) }, you: "driver" });
  control({ phase: "driving", driver: { ...me, since: ago(60_000) }, you: "viewer" });
  expect(notice()).toHaveTextContent("Moved to another window · 14:32");
  expect(within(strip()).getByText("You have the browser in another window")).toBeInTheDocument();
});

test("a refusal for background work is no strip line: it opens the Stop confirm", () => {
  setup(<Viewport.Strip />);
  serve({ type: "source", connected: true });
  const background = [{ taskId: "t1", kind: "shell", description: "npm run dev" }];
  serve({ type: "refused", code: "background_work", background });
  // Behind the modal confirm the strip is hidden from the tree: its notice line stays empty.
  const behind = screen.getByRole("region", { name: "Browser control", hidden: true });
  expect(within(behind).getAllByRole("status", { hidden: true }).at(-1)).toHaveTextContent(/^$/);
  expect(
    screen.getByRole("alertdialog", { name: "Stop Dev's background work?" }),
  ).toHaveTextContent("npm run dev");
});

// --- Stop and take over while pausing (spec §8.2, §8.4) ---

/** A takeover waiting on background work, with the browser connected (a stop needs a source). */
const pausingForTasks = (who: "driver" | "viewer") => {
  serve({ type: "source", connected: true });
  control({
    phase: "pausing",
    driver: { ...(who === "driver" ? me : ada), since: ago(1_000) },
    you: who,
    pausingFor: "tasks",
  });
};
const stopConfirm = () => screen.getByRole("alertdialog", { name: "Stop Dev's background work?" });
const openStopConfirm = async () => {
  await userEvent.click(within(strip()).getByRole("button", { name: "Stop and take over…" }));
  return stopConfirm();
};

test("pausing for tasks offers Stop and take over only to the driver, while a non-ambient task is live", async () => {
  setup(<Viewport.Strip />, LIVE);
  pausingForTasks("driver");
  expect(buttons()).toEqual(["Stop and take over…", "Cancel"]);
  // Another person's takeover waiting on the same tasks: nothing to press.
  pausingForTasks("viewer");
  expect(buttons()).toEqual([]);
  // The driver again, once the live summary lists no task: Cancel only.
  pausingForTasks("driver");
  await liveTasks([]);
  expect(buttons()).toEqual(["Cancel"]);
  // Waiting on something else, with tasks live: no Stop either.
  await liveTasks(LIVE);
  control({
    phase: "pausing",
    driver: { ...me, since: ago(1_000) },
    you: "driver",
    pausingFor: "turn",
  });
  expect(buttons()).toEqual(["Cancel"]);
});

test("confirming sends one take_over with stopBackground and no hand_back", async () => {
  setup(<Viewport.Strip />, LIVE);
  pausingForTasks("driver");
  const dialog = await openStopConfirm();
  expect(sent()).toEqual([]);
  expect(within(dialog).getByText("pnpm dev")).toBeInTheDocument();
  expect(within(dialog).getByText("Review the diff")).toBeInTheDocument();
  await userEvent.click(within(dialog).getByRole("button", { name: "Stop 2 tasks and take over" }));
  expect(sent()).toEqual([{ type: "take_over", stopBackground: true, device: expect.any(String) }]);
  await vi.waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
});

test.each([
  {
    when: "the takeover holds",
    change: () =>
      control({ phase: "driving", driver: { ...me, since: ago(1_000) }, you: "driver" }),
  },
  {
    when: "the takeover ends",
    change: () => control({ phase: "watching", driver: null, you: "viewer" }),
  },
  { when: "the tasks finish", change: () => liveTasks([]) },
])("the Stop confirm closes itself when $when, and sends nothing", async (c) => {
  setup(<Viewport.Strip />, LIVE);
  pausingForTasks("driver");
  await openStopConfirm();
  await c.change();
  await vi.waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
  expect(sent()).toEqual([]);
  // Closed for good: tasks coming back later don't reopen it.
  await liveTasks(LIVE);
  expect(screen.queryByRole("alertdialog")).toBeNull();
});

const confirmStop = async () => {
  const dialog = await openStopConfirm();
  await userEvent.click(within(dialog).getByRole("button", { name: "Stop 2 tasks and take over" }));
  await vi.waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
};
const stillRunning = "Pausing Dev… its background work is still running";

const stoppingLine = "Pausing Dev… stopping its background work";
/** The primary slot keeps Stop and take over…'s width, empty, so Cancel doesn't move. */
const placeholder = () => strip().querySelector("[data-strip-primary] [data-strip-placeholder]");

test("after confirming, the driver reads the designer's line, the clock goes on, and Cancel has focus", async () => {
  setup(<Viewport.Strip />, LIVE);
  serve({ type: "source", connected: true });
  const since = ago(70_500);
  control({ phase: "pausing", driver: { ...me, since }, you: "driver", pausingFor: "tasks" });
  expect(within(strip()).getByText(`${stillRunning} · 1:10`)).toBeInTheDocument();
  await confirmStop();
  // The elapsed time counts from the first Take over, not from the confirm.
  expect(within(strip()).getByText(`${stoppingLine} · 1:10`)).toBeInTheDocument();
  expect(within(strip()).queryByText(/still running/)).toBeNull();
  // Stop and take over… is gone but its slot stays, and Cancel is still there, with focus.
  expect(within(strip()).queryByRole("button", { name: "Stop and take over…" })).toBeNull();
  expect(placeholder()).not.toBeNull();
  const cancel = within(strip()).getByRole("button", { name: "Cancel" });
  expect(buttons()).toEqual(["Cancel"]);
  await vi.waitFor(() => expect(cancel).toHaveFocus());
  // The server's stopping flag takes over from the window's latch: same line, same clock.
  control({
    phase: "pausing",
    driver: { ...me, since },
    you: "driver",
    pausingFor: "tasks",
    stopping: true,
  });
  expect(within(strip()).getByText(`${stoppingLine} · 1:10`)).toBeInTheDocument();
  expect(buttons()).toEqual(["Cancel"]);
  expect(placeholder()).not.toBeNull();
});

test("the latch only bridges to the server's flag: once stopping arrived, the server decides", async () => {
  setup(<Viewport.Strip />, LIVE);
  pausingForTasks("driver");
  await confirmStop();
  control({
    phase: "pausing",
    driver: { ...me, since: ago(1_000) },
    you: "driver",
    pausingFor: "tasks",
    stopping: true,
  });
  pausingForTasks("driver");
  expect(within(strip()).getByText(stillRunning)).toBeInTheDocument();
  expect(buttons()).toEqual(["Stop and take over…", "Cancel"]);
});

test("the server's stopping flag alone hides Stop and take over… for the driver", () => {
  setup(<Viewport.Strip />, LIVE);
  control({
    phase: "pausing",
    driver: { ...me, since: ago(1_000) },
    you: "driver",
    pausingFor: "tasks",
    stopping: true,
  });
  expect(within(strip()).getByText(stoppingLine)).toBeInTheDocument();
  expect(buttons()).toEqual(["Cancel"]);
  expect(placeholder()).not.toBeNull();
});

test.each([
  {
    when: "the takeover holds",
    change: () =>
      control({ phase: "driving", driver: { ...me, since: ago(1_000) }, you: "driver" }),
  },
  {
    when: "the takeover ends",
    change: () => control({ phase: "watching", driver: null, you: "viewer" }),
  },
  {
    when: "the stop failed",
    change: () =>
      serve({
        type: "refused",
        code: "stop_failed",
        background: [{ taskId: "t1", kind: "shell", description: "pnpm dev" }],
      }),
  },
  {
    when: "Cancel is pressed",
    change: () => userEvent.click(within(strip()).getByRole("button", { name: "Cancel" })),
  },
])("the stop-requested line clears when $when", async (c) => {
  setup(<Viewport.Strip />, LIVE);
  pausingForTasks("driver");
  await confirmStop();
  expect(buttons()).toEqual(["Cancel"]);
  await c.change();
  // The next pause for tasks (or this one, still shown) offers the stop again.
  pausingForTasks("driver");
  expect(within(strip()).getByText(stillRunning)).toBeInTheDocument();
  expect(buttons()).toEqual(["Stop and take over…", "Cancel"]);
});

test("the stop-requested line clears once the live summary lists no task", async () => {
  setup(<Viewport.Strip />, LIVE);
  pausingForTasks("driver");
  await confirmStop();
  await liveTasks([]);
  expect(within(strip()).getByText(stillRunning)).toBeInTheDocument();
  await liveTasks(LIVE);
  expect(buttons()).toEqual(["Stop and take over…", "Cancel"]);
});

test("a Stop and take over from watching reads as the stop under way from the moment the confirm closes", async () => {
  setup(
    <>
      <Viewport.Strip />
      <Viewport.Frame />
    </>,
    LIVE,
  );
  serve({ type: "source", connected: true });
  control({ phase: "watching", driver: null, you: "viewer" });
  await userEvent.click(within(strip()).getByRole("button", { name: "Take over" }));
  await userEvent.click(
    within(stopConfirm()).getByRole("button", { name: "Stop 2 tasks and take over" }),
  );
  expect(sent()).toEqual([{ type: "take_over", stopBackground: true, device: expect.any(String) }]);
  await vi.waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
  // Before the server answers: the same line, Cancel, and focus on it.
  expect(within(strip()).getByText(stoppingLine)).toBeInTheDocument();
  expect(buttons()).toEqual(["Cancel"]);
  await vi.waitFor(() =>
    expect(within(strip()).getByRole("button", { name: "Cancel" })).toHaveFocus(),
  );
  control({
    phase: "pausing",
    driver: { ...me, since: ago(1_000) },
    you: "driver",
    pausingFor: "tasks",
    stopping: true,
  });
  expect(within(strip()).getByText(stoppingLine)).toBeInTheDocument();
  expect(buttons()).toEqual(["Cancel"]);
});

test("a refused Stop and take over from watching leaves no stop-requested line behind", async () => {
  setup(<Viewport.Strip />, LIVE);
  serve({ type: "source", connected: true });
  control({ phase: "watching", driver: null, you: "viewer" });
  await userEvent.click(within(strip()).getByRole("button", { name: "Take over" }));
  await userEvent.click(
    within(stopConfirm()).getByRole("button", { name: "Stop 2 tasks and take over" }),
  );
  await vi.waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
  serve({ type: "refused", code: "driver_present" });
  expect(within(strip()).queryByText(stoppingLine)).toBeNull();
  // A later plain takeover of its own that waits on the tasks offers the stop.
  pausingForTasks("driver");
  expect(buttons()).toEqual(["Stop and take over…", "Cancel"]);
});

test("after an adoption the old stop_failed doesn't bring Stop and take over… back: the new takeover is stopping", async () => {
  setup(<Viewport.Strip />, LIVE);
  pausingForTasks("driver");
  await confirmStop();
  // The relay adopted a fresh Stop and take over (new since), already stopping; then the old one's stop_failed.
  control({
    phase: "pausing",
    driver: { ...me, since: ago(500) },
    you: "driver",
    pausingFor: "tasks",
    stopping: true,
  });
  serve({
    type: "refused",
    code: "stop_failed",
    background: [{ taskId: "t1", kind: "shell", description: "pnpm dev" }],
  });
  expect(notice().textContent).toBe("Couldn't stop “pnpm dev”");
  expect(within(strip()).getByText(stoppingLine)).toBeInTheDocument();
  expect(buttons()).toEqual(["Cancel"]);
});

test.each([
  {
    stopping: true,
    pausingFor: "tasks",
    line: "Ada Lovelace is taking over · stopping Dev's background work",
  },
  {
    stopping: true,
    pausingFor: "turn",
    line: "Ada Lovelace is taking over · stopping Dev's background work",
  },
  {
    stopping: undefined,
    pausingFor: "tasks",
    line: "Ada Lovelace is taking over · Dev's background work is still running",
  },
])(
  "viewers of a takeover (stopping: $stopping, for $pausingFor) read the line with no buttons",
  (c) => {
    setup(<Viewport.Strip />, LIVE);
    control({
      phase: "pausing",
      driver: { ...ada, since: ago(1_000) },
      you: "viewer",
      pausingFor: c.pausingFor,
      ...(c.stopping ? { stopping: true } : {}),
    });
    expect(within(strip()).getByText(c.line)).toBeInTheDocument();
    expect(buttons()).toEqual([]);
  },
);

test.each([
  {
    when: "the takeover holds",
    change: () =>
      control({ phase: "driving", driver: { ...me, since: ago(1_000) }, you: "driver" }),
    focused: () => screen.getByRole("application", { name: "Dev's browser" }),
  },
  {
    when: "the takeover ends",
    change: () => control({ phase: "watching", driver: null, you: "viewer" }),
    focused: () => within(strip()).getByRole("button", { name: "Take over" }),
  },
  {
    when: "the tasks finish",
    change: () => liveTasks([]),
    focused: () => within(strip()).getByRole("button", { name: "Cancel" }),
  },
])("a Stop confirm that closes itself when $when leaves focus in the view", async (c) => {
  setup(
    <>
      <Viewport.Strip />
      <Viewport.Frame />
    </>,
    LIVE,
  );
  pausingForTasks("driver");
  await openStopConfirm();
  await c.change();
  await vi.waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
  await vi.waitFor(() => expect(c.focused()).toHaveFocus());
});

test("a stop_failed while pausing says which task didn't stop, then the strip is watching", async () => {
  setup(<Viewport.Strip />, LIVE);
  serve({ type: "source", connected: true });
  pausingForTasks("driver");
  const dialog = await openStopConfirm();
  await userEvent.click(within(dialog).getByRole("button", { name: "Stop 2 tasks and take over" }));
  await vi.waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
  serve({
    type: "refused",
    code: "stop_failed",
    background: [{ taskId: "t1", kind: "shell", description: "pnpm dev" }],
  });
  control({ phase: "watching", driver: null, you: "viewer" });
  expect(notice().textContent).toBe("Couldn't stop “pnpm dev”");
  // An error line with the alert icon, and the stop offered again: it can be retried.
  expect(notice().querySelector("svg")).not.toBeNull();
  expect(buttons()).toEqual(["Stop and take over…"]);
  expect(screen.queryByRole("alertdialog")).toBeNull();
  await userEvent.click(within(strip()).getByRole("button", { name: "Stop and take over…" }));
  expect(stopConfirm()).toBeInTheDocument();
});

/** The server's clock, an hour behind this window's. */
const SKEW = 60 * 60_000;
const serverAgo = (ms: number) => new Date(Date.now() - SKEW - ms).toISOString();

test("the idle countdown runs on the server's clock, not this window's", () => {
  vi.useFakeTimers({
    toFake: ["Date", "setInterval", "clearInterval", "setTimeout", "clearTimeout"],
  });
  setup(<Viewport.Strip />);
  control({
    phase: "driving",
    driver: { ...me, since: serverAgo(9 * 60_000) },
    you: "driver",
    now: serverAgo(0),
    idleAt: serverAgo(-59_000),
  });
  expect(within(strip()).getByText("Handing back in 0:59 without input")).toBeInTheDocument();
  act(() => vi.advanceTimersByTime(1_000));
  expect(within(strip()).getByText("Handing back in 0:58 without input")).toBeInTheDocument();
});

test("the pausing elapsed time counts on the server's clock, not this window's", () => {
  setup(<Viewport.Strip />);
  control({
    phase: "pausing",
    driver: { ...me, since: serverAgo(70_500) },
    you: "driver",
    now: serverAgo(0),
    pausingFor: "turn",
  });
  expect(within(strip()).getByText("Pausing Dev… stopping its turn · 1:10")).toBeInTheDocument();
});

test("a hand back the server couldn't do says so inline and keeps the drive", async () => {
  setup(<Viewport.Strip />);
  control({ phase: "driving", driver: { ...me, since: ago(1_000) }, you: "driver" });
  await userEvent.click(within(strip()).getByRole("button", { name: "Hand back" }));
  await userEvent.type(
    within(strip()).getByRole("textbox", { name: "Note for Dev (optional)" }),
    "{Enter}",
  );
  serve({ type: "error", code: "hand_back_failed" });
  control({ phase: "driving", driver: { ...me, since: ago(1_000) }, you: "driver" });
  expect(notice()).toHaveTextContent("Couldn't hand back. Try again.");
  expect(notice().querySelector("svg")).not.toBeNull();
  expect(within(strip()).getByRole("button", { name: "Hand back" })).toBeInTheDocument();
});

// --- The designer's review of the PR 2 shots ---

test("the page line stays through control and phase changes, and hides only while there is no source", () => {
  setup(
    <>
      <Viewport.PageLine />
      <Viewport.Strip />
    </>,
  );
  serve({ type: "page", url: "https://accounts.example.com/login", title: "Sign in" });
  // No source yet: no frame to vouch for.
  expect(screen.queryByText("example.com")).toBeNull();
  serve({ type: "source", connected: true });
  expect(screen.getByText("example.com")).toBeInTheDocument();
  control({ phase: "pausing", driver: { ...me, since: ago(1_000) }, you: "driver" });
  control({ phase: "driving", driver: { ...me, since: ago(1_000) }, you: "driver" });
  expect(screen.getByText("example.com")).toBeInTheDocument();
  control({ phase: "driving", driver: { ...ada, since: ago(1_000) }, you: "viewer" });
  control({ phase: "watching", driver: null, you: "viewer" });
  expect(screen.getByText("example.com")).toBeInTheDocument();
  serve({ type: "source", connected: false });
  expect(screen.queryByText("example.com")).toBeNull();
});

test("a socket that reconnects drops the old page until the relay sends the current one", () => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  setup(<Viewport.PageLine />);
  serve({ type: "source", connected: true });
  serve({ type: "page", url: "https://old.example/", title: "" });
  expect(screen.getByText("old.example")).toBeInTheDocument();
  act(() => lastWs().drop());
  act(() => vi.advanceTimersByTime(1_000));
  act(() => lastWs().open());
  serve({ type: "source", connected: true });
  expect(screen.queryByText("old.example")).toBeNull();
  serve({ type: "page", url: "https://new.example/", title: "" });
  expect(screen.getByText("new.example")).toBeInTheDocument();
});

test.each([
  { source: "connecting", to: () => {}, word: "Connecting…" },
  {
    source: "unreachable",
    to: () => serve({ type: "source", connected: false }),
    word: "Not live",
  },
  {
    source: "stopped",
    to: async () => {
      serve(frameMessage(1));
      await act(async () => {});
      serve({ type: "source", connected: false });
    },
    word: "Not live",
  },
  {
    source: "hibernated",
    to: () => serve({ type: "source", connected: false, reason: "hibernated" }),
    word: "Hibernated",
  },
])("with no source ($source) the strip says $word and holds Take over", async (c) => {
  setup(<Viewport.Strip />);
  control({ phase: "watching", driver: null, you: "viewer" });
  await c.to();
  expect(within(strip()).getByText(c.word)).toBeInTheDocument();
  expect(within(strip()).queryByText("Live")).toBeNull();
  const take = within(strip()).getByRole("button", { name: "Take over" });
  expect(take).toHaveAttribute("aria-disabled", "true");
  expect(take).toHaveAccessibleDescription("The browser isn't connected");
  fireEvent.click(take);
  expect(sent()).toEqual([]);
  // Once it's live, Take over is offered.
  serve({ type: "source", connected: true });
  expect(within(strip()).getByText("Live")).toBeInTheDocument();
  expect(within(strip()).getByRole("button", { name: "Take over" })).not.toHaveAttribute(
    "aria-disabled",
  );
});

test("the typing hint follows the frame's focus, and is gone with no source", () => {
  setup(
    <>
      <Viewport.Strip />
      <Viewport.Frame />
    </>,
  );
  serve({ type: "source", connected: true });
  control({ phase: "driving", driver: { ...me, since: ago(1_000) }, you: "driver" });
  const frame = screen.getByRole("application", { name: "Dev's browser" });
  act(() => (document.activeElement as HTMLElement | null)?.blur());
  expect(within(strip()).getByText("Click the page to type")).toBeInTheDocument();
  // Only the frame's description says it: no visible hint claims the keys.
  expect(within(strip()).getAllByText("Typing goes to the browser · F6 to leave")).toHaveLength(1);
  act(() => frame.focus());
  // The visible hint, and the frame's own description (which says it whatever the hint shows).
  expect(within(strip()).getAllByText("Typing goes to the browser · F6 to leave")).toHaveLength(2);
  expect(within(strip()).queryByText("Click the page to type")).toBeNull();
  expect(frame).toHaveAccessibleDescription("Typing goes to the browser · F6 to leave");
  act(() => within(strip()).getByRole("button", { name: "Hand back" }).focus());
  expect(within(strip()).getByText("Click the page to type")).toBeInTheDocument();
  serve({ type: "source", connected: false });
  expect(within(strip()).queryByText("Click the page to type")).toBeNull();
  expect(within(strip()).getAllByText("Typing goes to the browser · F6 to leave")).toHaveLength(1);
});

test("on a phone the watchers open as a drawer with each name, and Escape closes it", async () => {
  const real = window.matchMedia;
  window.matchMedia = ((query: string) => ({
    matches: query === "(width < 48rem)",
    media: query,
    addEventListener: () => {},
    removeEventListener: () => {},
  })) as unknown as typeof window.matchMedia;
  try {
    setup(<Viewport.Strip />);
    serve({ type: "source", connected: true });
    control({
      phase: "driving",
      driver: { ...me, since: ago(1_000) },
      you: "driver",
      viewers: { count: 2, names: ["Ada Lovelace", "Grace Hopper"] },
    });
    const trigger = within(strip()).getByRole("button", { name: "2 others watching" });
    await userEvent.click(trigger);
    const drawer = await screen.findByRole("dialog", { name: "2 others watching" });
    expect(
      within(drawer)
        .getAllByRole("listitem")
        .map((li) => li.textContent),
    ).toEqual(["AL" + "Ada Lovelace", "GH" + "Grace Hopper"]);
    await userEvent.keyboard("{Escape}");
    expect(drawer).toHaveAttribute("data-state", "closed");
    endAnimation(drawer);
    expect(screen.queryByRole("dialog")).toBeNull();
  } finally {
    window.matchMedia = real;
  }
});

test("the Stop confirm for one task speaks of it in the singular", async () => {
  setup(<Viewport.Strip />, [LIVE[0] as LiveTask]);
  serve({ type: "source", connected: true });
  control({ phase: "watching", driver: null, you: "viewer" });
  await userEvent.click(within(strip()).getByRole("button", { name: "Take over" }));
  const dialog = stopConfirm();
  expect(within(dialog).getByText("This stops and can't be restarted:")).toBeInTheDocument();
  expect(
    within(dialog).getByText("Dev is told you stopped it to take over its browser."),
  ).toBeInTheDocument();
  expect(
    within(dialog).getByText("If its browser was started by this task, the browser stops too."),
  ).toBeInTheDocument();
  expect(
    within(dialog).getByRole("button", { name: "Stop 1 task and take over" }),
  ).toBeInTheDocument();
});

test("the Stop confirm for several tasks speaks of them in the plural", async () => {
  setup(<Viewport.Strip />, LIVE);
  serve({ type: "source", connected: true });
  control({ phase: "watching", driver: null, you: "viewer" });
  await userEvent.click(within(strip()).getByRole("button", { name: "Take over" }));
  const dialog = stopConfirm();
  expect(within(dialog).getByText("These stop and can't be restarted:")).toBeInTheDocument();
  expect(
    within(dialog).getByText("Dev is told you stopped them to take over its browser."),
  ).toBeInTheDocument();
});

// Design 7: the request line, while the agent's live summary has an open handoff request.
const setHandoff = (handoff: object | null) =>
  qc.setQueryData(agentDetailQueryOptions(agent.ref).queryKey, {
    agent: {
      ref: agent.ref,
      displayName: agent.name,
      background: { tasks: [], crons: 0 },
      handoff,
    },
  } as never);
/** The one element whose own text is `text` (the line spans several elements). */
const line = (text: string) =>
  screen.getByText((_, el) => el?.tagName === "P" && el.textContent === text);
const request = (o: object = {}) => ({
  reason: "Log in to X",
  to: { ref: me.ref, name: me.name },
  at: at(14, 32),
  ...o,
});
function setupRequest(handoff: object | null, who: { ref: string; name: string } = agent) {
  qc = new QueryClient();
  const session: Session = {
    user: { id: "u1", name: me.name, handle: "or", email: "or@example.com", ref: me.ref },
  };
  qc.setQueryData(sessionQueryOptions.queryKey, session);
  setHandoff(handoff);
  render(
    <QueryClientProvider client={qc}>
      <TooltipProvider>
        <Viewport.Provider agent={who} available browserView>
          <Viewport.RequestLine />
          <Viewport.Strip />
        </Viewport.Provider>
      </TooltipProvider>
    </QueryClientProvider>,
  );
  act(() => lastWs().open());
}

test("the strip shows '<agent> asked you · <time>: “<reason>”' while a request is open", () => {
  setupRequest(request());
  serve({ type: "source", connected: true });
  control({ phase: "watching", driver: null, you: "viewer" });
  // The time comes before the reason, so a clamp never hides it; it keeps its dot when the line wraps (a
  // no-break space before it). The reason is quoted.
  expect(line("Dev asked you\u00a0· 14:32: “Log in to X”")).toBeInTheDocument();
  // Inline text, never a toast or an alert; the strip and its reserved notice line are unchanged.
  expect(screen.queryByRole("alert")).toBeNull();
  expect(buttons()).toEqual(["Take over"]);
  expect(notice()).toHaveTextContent(/^$/);
});

test("a request to someone else names them", () => {
  setupRequest(request({ to: ada }));
  expect(line("Dev asked Ada Lovelace\u00a0· 14:32: “Log in to X”")).toBeInTheDocument();
});

test("no request, no line; a status frame without the request removes it", async () => {
  setupRequest(request());
  expect(screen.getByText("“Log in to X”")).toBeInTheDocument();
  // The hand-back's agent_status frame leaves the request out; React Query tells its observers on
  // the next tick.
  await act(async () => {
    applyStatusFrames(qc, [
      {
        type: "agent_status",
        agent: agent.ref,
        status: "idle",
        turnOpen: false,
        restartPending: false,
        restartWaitingOn: 0,
        restartChanges: [],
      },
    ]);
    await new Promise((r) => setTimeout(r, 0));
  });
  expect(screen.queryByText("“Log in to X”")).toBeNull();
  expect(screen.queryByText(/asked you/)).toBeNull();
});

test("the agent's and the asked person's names are bidi-isolated: an RTL override can't reorder the line", () => {
  const rtl = "\u202eRTL\u202c";
  setupRequest(request({ to: { ref: "x", name: `Ada ${rtl}` } }), {
    ref: agent.ref,
    name: `Dev ${rtl}`,
  });
  const p = screen.getByText("“Log in to X”").closest("p") as HTMLElement;
  const agentName = within(p).getByText(`Dev ${rtl}`);
  const toName = within(p).getByText(`Ada ${rtl}`);
  for (const el of [agentName, toName]) {
    expect(el.tagName).toBe("BDI");
    expect(el).toHaveAttribute("dir", "auto");
  }
  // The words around them stay outside the isolates.
  expect(agentName.textContent).not.toMatch(/asked/);
  expect(p).toHaveTextContent(/asked Ada .*: “Log in to X”/);
});

test("the reason in the request line is plain, bidi-isolated text: markdown shows literally", () => {
  const reason = "**Log in** to [X](https://evil.example) <@abc>";
  setupRequest(request({ reason }));
  // Quoted inside the isolate: the quotes can't be reordered away from the words.
  const shown = screen.getByText(`“${reason}”`);
  expect(shown.tagName).toBe("BDI");
  expect(document.querySelector("strong, a[href*='evil']")).toBeNull();
});

test("an invisible or bidi control in the request line's reason shows as a token", () => {
  setupRequest(request({ reason: "Log in\u202e to X" }));
  expect(screen.getByText("“Log in⟨U+202E⟩ to X”").tagName).toBe("BDI");
});

test("a request from a previous day shows its date before the time; the full timestamp is its title", () => {
  const d = new Date();
  d.setDate(d.getDate() - 3);
  d.setHours(11, 51, 0, 0);
  setupRequest(request({ at: d.toISOString() }));
  const months = "Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec".split(" ");
  const year = d.getFullYear() === new Date().getFullYear() ? "" : ` ${d.getFullYear()}`;
  const shown = `${d.getDate()} ${months[d.getMonth()]}${year}, 11:51`;
  expect(line(`Dev asked you\u00a0· ${shown}: “Log in to X”`)).toBeInTheDocument();
  expect(screen.getByText(shown)).toHaveAttribute("title", d.toLocaleString());
});

/** The line's box overflows its clamp (jsdom has no layout): what a long reason on a phone measures. */
function overflowing() {
  vi.spyOn(HTMLElement.prototype, "scrollHeight", "get").mockImplementation(function (
    this: HTMLElement,
  ) {
    return this.tagName === "P" ? 80 : 0;
  });
  vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockImplementation(function (
    this: HTMLElement,
  ) {
    return this.tagName === "P" ? 40 : 0;
  });
}

test("below md a long request line clamps to two lines with Show all, which expands it in place", async () => {
  overflowing();
  setupRequest(request({ reason: "Log in to the vendor portal ".repeat(12).trim() }));
  const p = screen.getByText(/^“Log in to the vendor portal/).closest("p") as HTMLElement;
  // The clamp is below md only; from md up the line is whole.
  expect(p.className).toMatch(/(^|\s)max-md:line-clamp-2(\s|$)/);
  expect(p.className).not.toMatch(/(^|\s)line-clamp-2(\s|$)/);
  const more = screen.getByRole("button", { name: "Show all" });
  expect(more.className).toMatch(/md:hidden/);
  await userEvent.click(more);
  expect(p.className).not.toMatch(/line-clamp/);
  expect(screen.queryByRole("button", { name: "Show all" })).toBeNull();
});

test("a request line that fits has no Show all", () => {
  setupRequest(request());
  expect(screen.queryByRole("button", { name: "Show all" })).toBeNull();
});
