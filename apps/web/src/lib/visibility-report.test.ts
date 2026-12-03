import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { reportVisibility, VISIBLE_REFRESH_MS } from "./visibility-report";

let state: DocumentVisibilityState;
const sent: unknown[] = [];
const conn = {
  send: (m: unknown) => {
    sent.push(m);
    return true;
  },
};

function setVisibility(v: DocumentVisibilityState) {
  state = v;
  document.dispatchEvent(new Event("visibilitychange"));
}

beforeEach(() => {
  vi.useFakeTimers();
  state = "visible";
  sent.length = 0;
  vi.spyOn(document, "visibilityState", "get").mockImplementation(() => state);
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

test("sends visible on start, hidden on visibilitychange, and refreshes visible every 30 s", () => {
  const stop = reportVisibility(conn);
  expect(sent).toEqual([{ type: "visibility", visible: true }]);
  setVisibility("hidden");
  expect(sent.at(-1)).toEqual({ type: "visibility", visible: false });
  sent.length = 0;
  vi.advanceTimersByTime(VISIBLE_REFRESH_MS * 2); // hidden: no refresh
  expect(sent).toEqual([]);
  setVisibility("visible");
  sent.length = 0;
  vi.advanceTimersByTime(VISIBLE_REFRESH_MS);
  expect(sent).toEqual([{ type: "visibility", visible: true }]);
  vi.advanceTimersByTime(VISIBLE_REFRESH_MS);
  expect(sent).toHaveLength(2);
  stop();
});

test("stops after the returned function is called", () => {
  const stop = reportVisibility(conn);
  stop();
  sent.length = 0;
  setVisibility("hidden");
  vi.advanceTimersByTime(VISIBLE_REFRESH_MS * 3);
  expect(sent).toEqual([]);
});
