import { expect, test } from "vitest";
import { parseNumbered } from "./read-result.ts";

test("the N→ prefixes come off into line numbers", () => {
  expect(parseNumbered("     1→const a = 1;\n     2→const b = 2;")).toEqual([
    { n: 1, text: "const a = 1;" },
    { n: 2, text: "const b = 2;" },
  ]);
});

test("the older tab-separated prefixes parse the same way", () => {
  expect(parseNumbered("50\tfirst\n51\tsecond")).toEqual([
    { n: 50, text: "first" },
    { n: 51, text: "second" },
  ]);
});

test("a line whose text holds an arrow keeps it after the number", () => {
  expect(parseNumbered("   7→a → b")).toEqual([{ n: 7, text: "a → b" }]);
});

test("CRLF line endings are read as LF", () => {
  expect(parseNumbered("1→a\r\n2→b")).toEqual([
    { n: 1, text: "a" },
    { n: 2, text: "b" },
  ]);
});

test("an unnumbered line is kept without a number", () => {
  expect(parseNumbered("1→a\nnot numbered")).toEqual([
    { n: 1, text: "a" },
    { n: null, text: "not numbered" },
  ]);
});

test("a system-reminder block the CLI appends is dropped", () => {
  expect(
    parseNumbered("1→a\n2→b\n\n<system-reminder>\nThis file has been read.\n</system-reminder>"),
  ).toEqual([
    { n: 1, text: "a" },
    { n: 2, text: "b" },
  ]);
});

test("trailing blank unnumbered lines are dropped", () => {
  expect(parseNumbered("1→a\n\n  \n")).toEqual([{ n: 1, text: "a" }]);
});

test("empty content has no lines", () => {
  expect(parseNumbered("")).toEqual([]);
});
