import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { delayFor, retryDelays, startRetries } from "./retry.ts";

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe("retries", () => {
  test("the delays are 5 s, 15 s, 60 s, then every 5 minutes", () => {
    expect(retryDelays).toEqual([5_000, 15_000, 60_000]);
    expect([0, 1, 2, 3, 4, 50].map(delayFor)).toEqual([
      5_000, 15_000, 60_000, 300_000, 300_000, 300_000,
    ]);
  });

  test("it retries on that schedule and stops when stopped", async () => {
    const retry = vi.fn(async () => {});
    const stop = startRetries(retry);
    const at = async (ms: number) => vi.advanceTimersByTimeAsync(ms);
    await at(4_999);
    expect(retry).toHaveBeenCalledTimes(0);
    await at(1);
    expect(retry).toHaveBeenCalledTimes(1);
    await at(15_000);
    expect(retry).toHaveBeenCalledTimes(2);
    await at(60_000);
    expect(retry).toHaveBeenCalledTimes(3);
    await at(299_999);
    expect(retry).toHaveBeenCalledTimes(3);
    await at(1);
    expect(retry).toHaveBeenCalledTimes(4);
    await at(300_000);
    expect(retry).toHaveBeenCalledTimes(5);
    stop();
    await at(1_000_000);
    expect(retry).toHaveBeenCalledTimes(5);
  });

  test("online retries at once and restarts the schedule", async () => {
    const retry = vi.fn(async () => {});
    const stop = startRetries(retry);
    await vi.advanceTimersByTimeAsync(5_000 + 15_000);
    expect(retry).toHaveBeenCalledTimes(2);
    window.dispatchEvent(new Event("online"));
    await vi.advanceTimersByTimeAsync(0);
    expect(retry).toHaveBeenCalledTimes(3);
    await vi.advanceTimersByTimeAsync(5_000);
    expect(retry).toHaveBeenCalledTimes(4);
    stop();
    window.dispatchEvent(new Event("online"));
    expect(retry).toHaveBeenCalledTimes(4);
  });

  test("a failing retry doesn't end the schedule", async () => {
    const retry = vi.fn(async () => {
      throw new Error("down");
    });
    const stop = startRetries(retry);
    await vi.advanceTimersByTimeAsync(5_000 + 15_000);
    expect(retry).toHaveBeenCalledTimes(2);
    stop();
  });
});
