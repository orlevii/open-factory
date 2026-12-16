import type { PushView } from "@brownie/shared";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { reportVisibility, VISIBLE_REFRESH_MS, viewOfPath } from "./visibility-report";

let state: DocumentVisibilityState;
const sent: unknown[] = [];
const conn = {
  send: (m: unknown) => {
    sent.push(m);
    return true;
  },
};

let view: PushView | null = null;
const views = new Set<() => void>();
const route = {
  current: () => view,
  subscribe: (fn: () => void) => {
    views.add(fn);
    return () => views.delete(fn);
  },
};
function navigate(v: PushView | null) {
  view = v;
  for (const fn of views) fn();
}

function setVisibility(v: DocumentVisibilityState) {
  state = v;
  document.dispatchEvent(new Event("visibilitychange"));
}

beforeEach(() => {
  vi.useFakeTimers();
  state = "visible";
  sent.length = 0;
  view = null;
  views.clear();
  vi.spyOn(document, "visibilityState", "get").mockImplementation(() => state);
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

test("sends visible on start, hidden on visibilitychange, and refreshes visible every 30 s", () => {
  const stop = reportVisibility(conn, route);
  expect(sent).toEqual([{ type: "visibility", visible: true, view: null }]);
  setVisibility("hidden");
  expect(sent.at(-1)).toEqual({ type: "visibility", visible: false, view: null });
  sent.length = 0;
  vi.advanceTimersByTime(VISIBLE_REFRESH_MS * 2); // hidden: no refresh
  expect(sent).toEqual([]);
  setVisibility("visible");
  sent.length = 0;
  vi.advanceTimersByTime(VISIBLE_REFRESH_MS);
  expect(sent).toEqual([{ type: "visibility", visible: true, view: null }]);
  vi.advanceTimersByTime(VISIBLE_REFRESH_MS);
  expect(sent).toHaveLength(2);
  stop();
});

test("stops after the returned function is called", () => {
  const stop = reportVisibility(conn, route);
  stop();
  sent.length = 0;
  setVisibility("hidden");
  navigate({ kind: "task", key: "T-2" });
  vi.advanceTimersByTime(VISIBLE_REFRESH_MS * 3);
  expect(sent).toEqual([]);
});

test("reports the view on start and again on every navigation, and the refresh carries the current view", () => {
  view = { kind: "chat", agent: "a" };
  const stop = reportVisibility(conn, route);
  expect(sent).toEqual([{ type: "visibility", visible: true, view: { kind: "chat", agent: "a" } }]);
  navigate({ kind: "task", key: "T-2" });
  expect(sent.at(-1)).toEqual({
    type: "visibility",
    visible: true,
    view: { kind: "task", key: "T-2" },
  });
  sent.length = 0;
  vi.advanceTimersByTime(VISIBLE_REFRESH_MS);
  expect(sent).toEqual([{ type: "visibility", visible: true, view: { kind: "task", key: "T-2" } }]);
  setVisibility("hidden");
  navigate(null); // a hidden window's navigation still reports, as hidden
  expect(sent.at(-1)).toEqual({ type: "visibility", visible: false, view: null });
  stop();
});

test("a frame the shell hides reports not visible, even when the document is visible", () => {
  const stop = reportVisibility(conn, route, () => false);
  expect(sent).toEqual([{ type: "visibility", visible: false, view: null }]);
  sent.length = 0;
  vi.advanceTimersByTime(VISIBLE_REFRESH_MS * 2); // not visible: no refresh
  expect(sent).toEqual([]);
  stop();
});

test("a shell visibility change re-reports at once", () => {
  let shellVisible = true;
  const shell = new Set<() => void>();
  const stop = reportVisibility(
    conn,
    route,
    () => shellVisible,
    (fn) => {
      shell.add(fn);
      return () => shell.delete(fn);
    },
  );
  shellVisible = false;
  for (const fn of shell) fn();
  expect(sent).toEqual([
    { type: "visibility", visible: true, view: null },
    { type: "visibility", visible: false, view: null },
  ]);
  stop();
  sent.length = 0;
  for (const fn of shell) fn();
  expect(sent).toEqual([]);
});

test("an unchanged shell-state sends no report", () => {
  const shell = new Set<() => void>();
  const stop = reportVisibility(
    conn,
    route,
    () => true,
    (fn) => {
      shell.add(fn);
      return () => shell.delete(fn);
    },
  );
  sent.length = 0;
  for (const fn of shell) fn(); // a shell-state that changed only the theme, say
  for (const fn of shell) fn();
  expect(sent).toEqual([]);
  // The 30 s refresh is untouched by it.
  vi.advanceTimersByTime(VISIBLE_REFRESH_MS);
  expect(sent).toEqual([{ type: "visibility", visible: true, view: null }]);
  stop();
});

test.each([
  ["/agents/abc123/chat", { kind: "chat", agent: "abc123" }],
  ["/agents/abc123/chat/", { kind: "chat", agent: "abc123" }],
  ["/agents/abc123/session", { kind: "agent", agent: "abc123" }],
  ["/agents/abc123/config", { kind: "agent", agent: "abc123" }],
  ["/agents/abc123/files/src/a.ts", { kind: "agent", agent: "abc123" }],
  ["/agents/abc123", { kind: "agent", agent: "abc123" }],
  ["/tasks/T-2", { kind: "task", key: "T-2" }],
  ["/tasks/T%2D2", { kind: "task", key: "T-2" }],
  ["/tasks", null],
  ["/agents", null],
  ["/inbox", null],
  ["/", null],
  ["/settings/credentials", null],
] as const)("the view of %s", (path, expected) => {
  expect(viewOfPath(path)).toEqual(expected);
});

// Chief of Staff design §10.5 (call 6): a form request's Inbox pane is a view a push can be about.
test.each([
  ["/inbox", { item: "i-42" }, { kind: "inbox", item: "i-42" }],
  ["/inbox/", { item: "i-42" }, { kind: "inbox", item: "i-42" }],
  ["/inbox", {}, null],
  ["/inbox", { item: "" }, null],
  ["/inbox", { item: 42 }, null],
  ["/inbox", { item: "x".repeat(201) }, null],
  ["/tasks", { item: "i-42" }, null],
  ["/agents/abc123/chat", { item: "i-42" }, { kind: "chat", agent: "abc123" }],
] as const)("the view of %s with search %j", (path, search, expected) => {
  expect(viewOfPath(path, search)).toEqual(expected);
});
