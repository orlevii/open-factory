import { describe, expect, test } from "vitest";
import { hunksFromAdd, hunksFromDelete, hunksFromUpdate } from "./hunks.ts";

describe("hunksFromAdd", () => {
  test("the new content is one all-added hunk", () => {
    expect(hunksFromAdd("alpha\n")).toEqual([
      { oldStart: 0, oldLines: 0, newStart: 1, newLines: 1, lines: ["+alpha"] },
    ]);
  });

  test("a last line without a newline still counts", () => {
    expect(hunksFromAdd("a\n\nb")).toEqual([
      { oldStart: 0, oldLines: 0, newStart: 1, newLines: 3, lines: ["+a", "+", "+b"] },
    ]);
  });

  test("an empty file has no hunks", () => {
    expect(hunksFromAdd("")).toEqual([]);
  });
});

describe("hunksFromDelete", () => {
  test("the old content is one all-removed hunk", () => {
    expect(hunksFromDelete("x\ny\n")).toEqual([
      { oldStart: 1, oldLines: 2, newStart: 0, newLines: 0, lines: ["-x", "-y"] },
    ]);
  });
});

describe("hunksFromUpdate", () => {
  test("bare unified hunks with omitted counts (F9)", () => {
    expect(hunksFromUpdate("@@ -1 +1 @@\n-alpha\n+beta\n")).toEqual([
      { oldStart: 1, oldLines: 1, newStart: 1, newLines: 1, lines: ["-alpha", "+beta"] },
    ]);
  });

  test("two hunks parse to two, context kept, an empty context line read as a space", () => {
    const diff = [
      "@@ -1,3 +1,3 @@",
      " one",
      "-two",
      "+TWO",
      "",
      "@@ -10,2 +10,0 @@ function tail()",
      "-ten",
      "-eleven",
      "\\ No newline at end of file",
      "",
    ].join("\n");
    expect(hunksFromUpdate(diff)).toEqual([
      { oldStart: 1, oldLines: 3, newStart: 1, newLines: 3, lines: [" one", "-two", "+TWO", " "] },
      {
        oldStart: 10,
        oldLines: 2,
        newStart: 10,
        newLines: 0,
        lines: ["-ten", "-eleven", "\\ No newline at end of file"],
      },
    ]);
  });

  test("file headers before the first hunk are skipped", () => {
    expect(hunksFromUpdate("--- a/x\n+++ b/x\n@@ -2 +2 @@\n-a\n+b\n")).toEqual([
      { oldStart: 2, oldLines: 1, newStart: 2, newLines: 1, lines: ["-a", "+b"] },
    ]);
  });

  test.each(["", "not a diff at all", "@@ bogus @@\n-a\n", "-a\n+b\n"])(
    "garbage %j gives no hunks and never throws",
    (diff) => {
      expect(hunksFromUpdate(diff)).toEqual([]);
    },
  );
});
