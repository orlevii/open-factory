import { describe, expect, test } from "vitest";
import { formatCount, formatModified, formatSize } from "./format";

describe("formatSize", () => {
  test.each([
    [0, "0 B"],
    [512, "512 B"],
    [1024, "1 KB"],
    [4300, "4.2 KB"],
    [10 * 1024, "10 KB"],
    [1_048_576, "1 MB"],
    [1_572_864, "1.5 MB"],
    [1_073_741_824, "1 GB"],
  ])("formatSize(%j) is %j", (bytes, expected) => {
    expect(formatSize(bytes)).toBe(expected);
  });
});

describe("formatModified", () => {
  const now = new Date(2025, 11, 1, 9, 0); // 1 Dec 2025, local time

  test("a file modified in the same year shows day, month and time without the year", () => {
    const iso = new Date(2025, 10, 30, 14, 32).toISOString();
    expect(formatModified(iso, now)).toBe("30 Nov, 14:32");
  });

  test("a file modified in another year shows the year too", () => {
    const iso = new Date(2024, 10, 30, 14, 32).toISOString();
    expect(formatModified(iso, now)).toBe("30 Nov 2024, 14:32");
  });

  test("the time is zero-padded and the day is not", () => {
    const iso = new Date(2025, 0, 5, 7, 5).toISOString();
    expect(formatModified(iso, now)).toBe("5 Jan, 07:05");
  });
});

describe("formatCount", () => {
  test.each([
    [0, "0"],
    [999, "999"],
    [31204, "31,204"],
  ])("formatCount(%j) is %j", (n, expected) => {
    expect(formatCount(n)).toBe(expected);
  });
});
