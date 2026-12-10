import { expect, test } from "vitest";
import { ellipsisSlack } from "./snug-ellipsis";

// Every glyph 8px wide, the ellipsis 10px.
const prefix = (n: number) => n * 8;

test("the blank after the ellipsis is the box less the glyphs that fit and the ellipsis", () => {
  // 100px box: 11 glyphs (88px) + 10px ellipsis = 98px, so 2px is left blank.
  expect(ellipsisSlack(100, 10, prefix, 20)).toBe(2);
  // 105px box: still 11 glyphs; 7px is left blank.
  expect(ellipsisSlack(105, 10, prefix, 20)).toBe(7);
});

test("a box the glyphs and ellipsis fill exactly leaves no blank", () => {
  expect(ellipsisSlack(98, 10, prefix, 20)).toBe(0);
});

test("a box too narrow for even the ellipsis leaves no blank to close", () => {
  expect(ellipsisSlack(6, 10, prefix, 20)).toBe(0);
});

test("a fractional blank rounds down, so the tail never overlaps the ellipsis", () => {
  expect(ellipsisSlack(100.9, 10, prefix, 20)).toBe(2);
});
