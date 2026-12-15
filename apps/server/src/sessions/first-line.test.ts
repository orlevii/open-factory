import { expect, test } from "vitest";
import { firstLine } from "./first-line.ts";

test("the first line of a brief, whole when it fits", () => {
  expect(firstLine("Check the pricing page\nand the footer")).toBe("Check the pricing page");
  expect(firstLine("\n\n  Start here  \nthen this")).toBe("Start here");
  expect(firstLine("")).toBe("");
});

test("a first line over 80 characters is cut at 80 with an ellipsis; exactly 80 is kept", () => {
  expect(firstLine("a".repeat(80))).toBe("a".repeat(80));
  expect(firstLine(`${"a".repeat(81)}\nmore`)).toBe(`${"a".repeat(80)}…`);
});
