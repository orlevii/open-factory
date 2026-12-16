import { act } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { resetDb, setupShell, workspace } from "~/test-shell.tsx";

beforeEach(resetDb);
afterEach(() => vi.useRealTimers());

const A = workspace("a.example", 0);
const B = workspace("b.example", 1);

describe("auto-retry for every workspace", () => {
  test("a live workspace that is not on screen retries too, once per host", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const { value, discover } = await setupShell("/w/b.example/", [A, B]);
    // A becomes live, then the user switches away from it.
    act(() => value().actions.open("a.example"));
    act(() => value().actions.open("b.example"));
    await act(async () => {
      await value().actions.recheck("a.example");
    });
    expect(value().state.status["a.example"]).toBe("unreachable");
    expect(value().state.current).toBe("b.example");
    discover.mockClear();
    await act(() => vi.advanceTimersByTimeAsync(5_000));
    expect(discover.mock.calls.map((c) => c[0])).toEqual(["https://a.example"]);
    // B going unreachable does not restart or double A's timer.
    await act(async () => {
      await value().actions.recheck("b.example");
    });
    discover.mockClear();
    await act(() => vi.advanceTimersByTimeAsync(15_000));
    const calls = discover.mock.calls.map((c) => c[0]).sort();
    // A's second try (5 s + 15 s in) and B's first (5 s after it failed): one each, no duplicate timers.
    expect(calls).toEqual(["https://a.example", "https://b.example"]);
  });

  test("it retries at once when the device comes back online", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const { value, discover } = await setupShell("/w/a.example/", [A]);
    await act(async () => {
      await value().actions.recheck("a.example");
    });
    discover.mockClear();
    window.dispatchEvent(new Event("online"));
    await act(() => vi.advanceTimersByTimeAsync(0));
    expect(discover).toHaveBeenCalledTimes(1);
  });
});
