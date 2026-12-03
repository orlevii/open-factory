import { expect, test } from "vitest";
import {
  atPhrase,
  formatBytes,
  formatClockTime,
  formatDay,
  formatDuration,
  formatDurationShort,
  formatResetTime,
  formatTokens,
} from "./format";

test("tokens", () => {
  expect(formatTokens(27545)).toBe("27.5k");
  expect(formatTokens(15259)).toBe("15.3k");
  expect(formatTokens(129052)).toBe("129k");
  expect(formatTokens(950)).toBe("950");
  // Millions, and the rounding at each unit boundary.
  expect(formatTokens(1_234_567)).toBe("1.2M");
  expect(formatTokens(123_456)).toBe("123k");
  expect(formatTokens(999_499)).toBe("999k");
  expect(formatTokens(999_500)).toBe("1.0M");
  expect(formatTokens(999_999)).toBe("1.0M");
  expect(formatTokens(99_949)).toBe("99.9k");
  expect(formatTokens(99_950)).toBe("100k");
});
// The number and its unit are joined by a no-break space (U+00A0), so a size never wraps.
test.each([
  [999, "999\u00a0B"],
  [1023, "1023\u00a0B"],
  [1024, "1\u00a0KB"],
  [70_000, "68\u00a0KB"],
  [1_048_575, "1.0\u00a0MB"], // never "1024 KB"
  [1_200_000, "1.1\u00a0MB"],
  [20 * 1024 * 1024 - 1, "20.0\u00a0MB"], // never "21.0 MB"
  [20 * 1024 * 1024, "20.0\u00a0MB"],
])("formatBytes(%i) is %s", (n, out) => expect(formatBytes(n)).toBe(out));
test("formatResetTime", () => {
  expect(formatResetTime(new Date(2026, 10, 19, 14, 30), new Date(2026, 10, 19, 9))).toBe("14:30");
  expect(formatResetTime(new Date(2026, 10, 20, 9, 10), new Date(2026, 10, 19, 9))).toBe(
    "Fri 09:10",
  );
  expect(formatResetTime(new Date(2026, 10, 25, 9, 10), new Date(2026, 10, 19, 9))).toBe(
    "Wed 09:10",
  );
  expect(formatResetTime(new Date(2026, 10, 27, 9, 10), new Date(2026, 10, 19, 9))).toBe(
    "27 Nov 09:10",
  );
});

test("formatDay: a local calendar day, the year only when it isn't this year", () => {
  const now = new Date(2026, 10, 20, 10);
  expect(formatDay(new Date(2026, 10, 19, 23, 59), now)).toBe("19 Nov");
  expect(formatDay(new Date(2026, 10, 22, 14, 32), now)).toBe("22 Nov");
  expect(formatDay(new Date(2025, 11, 31, 8), now)).toBe("31 Dec 2025");
});

test("atPhrase: local time with the preposition its output needs, past and future", () => {
  const now = new Date(2026, 10, 19, 15, 0); // Thu
  const at = (d: number, h = 14, m = 32, y = 2026) => new Date(y, 10, d, h, m);
  expect(atPhrase(at(19), now)).toBe("today at 14:32");
  expect(atPhrase(at(18), now)).toBe("yesterday at 14:32");
  expect(atPhrase(at(14), now)).toBe("on 14 Nov at 14:32");
  expect(atPhrase(at(14, 14, 32, 2025), now)).toBe("on 14 Nov 2025 at 14:32");
  expect(atPhrase(at(19, 16, 5), now)).toBe("today at 16:05");
  expect(atPhrase(at(22), now)).toBe("on Sun at 14:32");
  expect(atPhrase(at(28), now)).toBe("on 28 Nov at 14:32");
});

test.each([
  [0, "0s"],
  [42_000, "42s"],
  [69_000, "1m 09s"],
  [133_000, "2m 13s"],
  [3_780_000, "1h 03m"],
  [-5_000, "0s"],
])("formatDuration %i -> %s", (ms, text) => expect(formatDuration(ms)).toBe(text));

test.each([
  [240_000, "4m"],
  [270_000, "4m 30s"],
  [42_000, "42s"],
  [3_780_000, "1h 03m"],
])("formatDurationShort %i -> %s", (ms, text) => expect(formatDurationShort(ms)).toBe(text));

test("formatClockTime today is hand-padded 24h HH:MM, independent of locale", () => {
  const now = new Date(2026, 11, 3, 12, 0);
  for (const [h, m, want] of [
    [0, 5, "00:05"],
    [9, 3, "09:03"],
    [23, 59, "23:59"],
  ] as const) {
    expect(formatClockTime(new Date(2026, 11, 3, h, m).toISOString(), now)).toBe(want);
  }
});
