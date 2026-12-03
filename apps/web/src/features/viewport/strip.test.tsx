import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { TooltipProvider } from "@/components/ui/tooltip";
import { type Session, sessionQueryOptions } from "@/lib/session";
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
    sends: { type: "take_over" },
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
    sends: { type: "take_over" },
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

test("a viewer sees a takeover held by background work, with no buttons", () => {
  setup(<Viewport.Strip />);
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
  expect(screen.getByRole("group", { name: "Dev's browser" })).toHaveFocus();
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
  serve({ type: "page", url, title: "A page" });
  expect(screen.getByText(registrable)).toBeInTheDocument();
  expect(screen.queryByText(/bücher/)).toBeNull();
});

test("a trailing dot names the root, not a label: the registrable domain is still evil.com", () => {
  setup(<Viewport.PageLine />);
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
    line: "Couldn't stop npm run dev, tail -f log",
  },
  {
    name: "stop_failed without a list says its background tasks",
    msg: stopFailed([]),
    line: "Couldn't stop its background tasks",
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

test("a refusal for background work is no strip line: it waits for the Stop confirm", () => {
  setup(
    <>
      <Viewport.Strip />
      <RefusalProbe />
    </>,
  );
  const background = [{ taskId: "t1", kind: "shell", description: "npm run dev" }];
  serve({ type: "refused", code: "background_work", background });
  expect(notice()).toHaveTextContent(/^$/);
  expect(pendingRefusal()).toHaveTextContent(JSON.stringify(background));
  fireEvent.click(screen.getByRole("button", { name: "Stop and take over" }));
  expect(sent()).toEqual([{ type: "take_over", stopBackground: true }]);
  expect(pendingRefusal()).toHaveTextContent(/^$/);
});

const pendingRefusal = () => screen.getByRole("status", { name: "Pending refusal" });

/** Stands in for Task 2.8's Stop confirm: it reads the pending refusal and answers it. */
function RefusalProbe() {
  const { state, actions } = Viewport.useViewport();
  return (
    <>
      <output aria-label="Pending refusal">
        {state.backgroundRefusal ? JSON.stringify(state.backgroundRefusal.tasks) : ""}
      </output>
      <button type="button" onClick={() => actions.takeOver({ stopBackground: true })}>
        Stop and take over
      </button>
    </>
  );
}
