import { expect, test } from "vitest";
import { briefLine } from "./brief-line.ts";

test("the first line of a brief, whole when it fits", () => {
  expect(briefLine("Check the pricing page\nand the footer")).toBe("Check the pricing page");
  expect(briefLine("\n\n  Start here  \nthen this")).toBe("Start here");
  expect(briefLine("")).toBe("");
});

test("a first line over 80 characters is cut at 80 with an ellipsis; exactly 80 is kept", () => {
  expect(briefLine("a".repeat(80))).toBe("a".repeat(80));
  expect(briefLine(`${"a".repeat(81)}\nmore`)).toBe(`${"a".repeat(80)}…`);
});
