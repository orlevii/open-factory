import { beforeEach, describe, expect, test } from "vitest";
import {
  decided,
  HINT_SNOOZE_MS,
  type HintRecord,
  hintDue,
  notNow,
  readHint,
  recordDay,
  writeHint,
} from "./hint-policy";

const fresh: HintRecord = { days: [], dismissals: 0 };
const day1 = new Date(2026, 0, 5, 9, 0);
const day1Later = new Date(2026, 0, 5, 22, 30);
const day2 = new Date(2026, 0, 6, 8, 0);

beforeEach(() => localStorage.clear());

describe("hint policy", () => {
  test("a first day of use is not enough; a second distinct day makes the hint due", () => {
    const one = recordDay(fresh, day1);
    expect(hintDue(one, day1.getTime(), 2)).toBe(false);
    expect(hintDue(one, day1.getTime(), 1)).toBe(true);
    const two = recordDay(one, day2);
    expect(hintDue(two, day2.getTime(), 2)).toBe(true);
  });

  test("two visits on the same day count once", () => {
    const r = recordDay(recordDay(fresh, day1), day1Later);
    expect(r.days).toEqual(["2026-01-05"]);
    expect(hintDue(r, day1Later.getTime(), 2)).toBe(false);
  });

  test("keeps at most the two most recent distinct days", () => {
    const r = recordDay(recordDay(recordDay(fresh, day1), day2), new Date(2026, 0, 9));
    expect(r.days).toEqual(["2026-01-06", "2026-01-09"]);
  });

  test("Not now hides it for 14 days, then it is due again", () => {
    const base = recordDay(recordDay(fresh, day1), day2);
    const now = day2.getTime();
    const snoozed = notNow(base, now);
    expect(hintDue(snoozed, now, 2)).toBe(false);
    expect(hintDue(snoozed, now + HINT_SNOOZE_MS - 1, 2)).toBe(false);
    expect(hintDue(snoozed, now + HINT_SNOOZE_MS, 2)).toBe(true);
  });

  test("the second Not now hides it for good", () => {
    const base = recordDay(recordDay(fresh, day1), day2);
    const now = day2.getTime();
    const twice = notNow(notNow(base, now), now + HINT_SNOOZE_MS);
    expect(hintDue(twice, now + 365 * 86_400_000, 2)).toBe(false);
  });

  test("deciding (installed or turned on) hides it for good", () => {
    const base = recordDay(recordDay(fresh, day1), day2);
    expect(hintDue(decided(base), day2.getTime(), 2)).toBe(false);
  });

  test("a record round-trips through storage", () => {
    const r = notNow(recordDay(fresh, day1), day1.getTime());
    writeHint("bwn-install-hint", r);
    expect(readHint("bwn-install-hint")).toEqual(r);
    expect(readHint("bwn-notify-hint")).toEqual(fresh);
  });

  test.each([
    ["missing", null],
    ["not JSON", "{nope"],
    ["wrong shape", JSON.stringify({ days: "x", dismissals: "y" })],
    ["a non-object", "7"],
  ])("a corrupt or missing record reads as fresh (%s)", (_n, raw) => {
    if (raw !== null) localStorage.setItem("bwn-install-hint", raw);
    expect(readHint("bwn-install-hint")).toEqual(fresh);
  });
});
