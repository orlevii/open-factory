import { describe, expect, test } from "vitest";
import { parseSearch } from "./search-result.ts";

const files = (n: number) => Array.from({ length: n }, (_, i) => `/work/app/src/f${i + 1}.ts`);

describe("parseSearch", () => {
  test("Found N files, then the list", () => {
    expect(parseSearch("Found 2 files\n/a.ts\n/b.ts", "files")).toEqual({
      kind: "files",
      count: 2,
      files: ["/a.ts", "/b.ts"],
    });
  });
  test("Found 1 file", () => {
    expect(parseSearch("Found 1 file\n/a.ts", "files")?.count).toBe(1);
  });
  test("a bare list (Glob) counts its lines and drops the truncation note", () => {
    const r = parseSearch(
      "/a.ts\n/b.ts\n/c.ts\n(Results are truncated. Consider using a more specific path or pattern.)\n",
      "files",
    );
    expect(r).toEqual({ kind: "files", count: 3, files: ["/a.ts", "/b.ts", "/c.ts"] });
  });
  test("no results", () => {
    expect(parseSearch("No files found", "files")).toEqual({ kind: "files", count: 0, files: [] });
    expect(parseSearch("No matches found", "content")?.count).toBe(0);
    expect(parseSearch("", "files")?.count).toBe(0);
  });
  test("the list is bounded to 200 with the true count", () => {
    const r = parseSearch(`Found 500 files\n${files(500).join("\n")}`, "files");
    expect(r?.count).toBe(500);
    expect(r?.kind === "files" && r.files.length).toBe(200);
  });
  test("content hits group by file", () => {
    const r = parseSearch("/a.ts:3:const x = 1\n/a.ts:9:x++\n/b.ts:1:import x", "content");
    expect(r).toEqual({
      kind: "content",
      count: 3,
      groups: [
        {
          file: "/a.ts",
          lines: [
            { text: "3:const x = 1", match: true },
            { text: "9:x++", match: true },
          ],
        },
        { file: "/b.ts", lines: [{ text: "1:import x", match: true }] },
      ],
    });
  });
  test("a match in a file whose name starts with a known file and a dash is a match, not context", () => {
    const r = parseSearch(
      ["src/a.ts:1:x", "src/a.ts-old.ts:3:x", "src/a.ts-2-ctx"].join("\n"),
      "content",
    );
    expect(r).toEqual({
      kind: "content",
      count: 2,
      groups: [
        { file: "src/a.ts", lines: [{ text: "1:x", match: true }] },
        { file: "src/a.ts-old.ts", lines: [{ text: "3:x", match: true }] },
        { file: "src/a.ts", lines: [{ text: "2-ctx", match: false }] },
      ],
    });
  });
  test("context lookup stays linear in the number of files", () => {
    const files = Array.from({ length: 2000 }, (_, i) => `src/dir/file-${i}.ts`);
    const lines = files.flatMap((f) => [`${f}:1:hit`, `${f}-2-ctx`]);
    const t = performance.now();
    const r = parseSearch(lines.join("\n"), "content");
    expect(performance.now() - t).toBeLessThan(100);
    expect(r?.count).toBe(2000);
  });
  test("context lines (path-N-text) and -- separators are shown but never counted", () => {
    const r = parseSearch(
      [
        "src/retry-policy.ts-10-// before",
        "src/retry-policy.ts:11:const retries = 3;",
        "src/retry-policy.ts-12-// after: with a colon",
        "--",
        "src/retry-policy.ts-40-x",
        "src/retry-policy.ts:41:retries++",
        "src/b.ts:1:import { retries } from './retry-policy';",
      ].join("\n"),
      "content",
    );
    expect(r?.count).toBe(3);
    expect(r).toEqual({
      kind: "content",
      count: 3,
      groups: [
        {
          file: "src/retry-policy.ts",
          lines: [
            { text: "10-// before", match: false },
            { text: "11:const retries = 3;", match: true },
            { text: "12-// after: with a colon", match: false },
            { text: "40-x", match: false },
            { text: "41:retries++", match: true },
          ],
        },
        {
          file: "src/b.ts",
          lines: [{ text: "1:import { retries } from './retry-policy';", match: true }],
        },
      ],
    });
  });
  test("count mode: path:N lines, totals from the closing Found line", () => {
    const r = parseSearch(
      "src/a.ts:3\nsrc/b-c.ts:8\nsrc/d.ts:1\n\nFound 12 total occurrences across 3 files.",
      "count",
    );
    expect(r).toEqual({
      kind: "counts",
      count: 12,
      fileCount: 3,
      files: [
        { file: "src/a.ts", n: 3 },
        { file: "src/b-c.ts", n: 8 },
        { file: "src/d.ts", n: 1 },
      ],
    });
  });
  test("count mode without the Found line sums the lines; odd lines stay plain", () => {
    const r = parseSearch("src/a.ts:3\nsomething else\nsrc/b.ts:2", "count");
    expect(r).toEqual({
      kind: "counts",
      count: 5,
      fileCount: 3,
      files: [{ file: "src/a.ts", n: 3 }, { file: "something else" }, { file: "src/b.ts", n: 2 }],
    });
  });
  test("content lines without a file prefix stay in one unnamed group, beside valid hits", () => {
    const r = parseSearch("/a.ts:3:const x = 1\njust a line\nanother", "content");
    expect(r).toEqual({
      kind: "content",
      count: 3,
      groups: [
        { file: "/a.ts", lines: [{ text: "3:const x = 1", match: true }] },
        {
          file: "",
          lines: [
            { text: "just a line", match: true },
            { text: "another", match: true },
          ],
        },
      ],
    });
  });
  test("a one-file search (no file prefix): `12:text` hits and `12-text` context keep their count", () => {
    const r = parseSearch("12:const a = 1\n13-  // note\n--\n40:const b = 2", "content");
    expect(r).toEqual({
      kind: "content",
      count: 2,
      groups: [
        {
          file: "",
          lines: [
            { text: "12:const a = 1", match: true },
            { text: "13-  // note", match: false },
            { text: "40:const b = 2", match: true },
          ],
        },
      ],
    });
    expect(parseSearch("Found 1 line\n7:x", "content")).toMatchObject({ count: 1 });
  });
  test("a content result with no recognised line at all is not a search result: undefined", () => {
    expect(parseSearch("just a line\nanother", "content")).toBeUndefined();
  });
  test("a Grep error string parses to nothing", () => {
    expect(parseSearch("ripgrep: regex parse error", "content")).toBeUndefined();
  });
});
