import type { SearchResult, ToolDetail } from "@open-factory/shared";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, expect, test } from "vitest";
import { resetSeq } from "@/test/session-fixtures";
import { RowHarness, rowToggle, toolRow } from "./test-row";

beforeEach(() => resetSeq());

const files = (n: number) => Array.from({ length: n }, (_, i) => `/work/app/src/f${i + 1}.ts`);

/** The search detail the adapter parsed out of a result's text. */
const found = (result: SearchResult): ToolDetail => ({ op: "search", result });
const fileResult = (list: string[], count = list.length): SearchResult => ({
  kind: "files",
  count,
  files: list,
});

test("collapsed Grep: pattern in path · 6 files, from the parsed result", () => {
  render(
    <RowHarness
      row={toolRow(
        "Grep",
        { pattern: "retryCount", path: "apps/web" },
        { op: "search", mode: "files", pattern: "retryCount", path: "apps/web" },
        { text: "Found 6 files", detail: found(fileResult(files(6))) },
      )}
    />,
  );
  expect(rowToggle()).toHaveTextContent(/^retryCount in apps\/web · 6 files$/);
});

test("collapsed Glob without a path: pattern · N files", () => {
  render(
    <RowHarness
      row={toolRow(
        "Glob",
        { pattern: "**/*.tsx" },
        { op: "search", mode: "files", pattern: "**/*.tsx" },
        { text: files(3).join("\n"), detail: found(fileResult(files(3))) },
      )}
    />,
  );
  expect(rowToggle()).toHaveTextContent(/^\*\*\/\*\.tsx · 3 files$/);
});

test("collapsed while running: the pattern alone", () => {
  render(
    <RowHarness
      row={toolRow(
        "Grep",
        { pattern: "todo", path: "src" },
        { op: "search", mode: "files", pattern: "todo", path: "src" },
      )}
    />,
  );
  expect(rowToggle()).toHaveTextContent(/^todo in srcRunning$/);
});

test("expanded: the first 20 files as rows, then Show all N files in place", async () => {
  render(
    <RowHarness
      open
      row={toolRow(
        "Grep",
        { pattern: "x" },
        { op: "search", mode: "files", pattern: "x" },
        { text: "Found 26 files", detail: found(fileResult(files(26))) },
      )}
    />,
  );
  const items = screen.getAllByRole("listitem");
  expect(items).toHaveLength(20);
  expect(items[0]).toHaveTextContent("/work/app/src/f1.ts");
  const all = screen.getByRole("button", { name: "Show all 26 files" });
  expect(all).toHaveAttribute("data-expands");
  await userEvent.click(all);
  expect(screen.getAllByRole("listitem")).toHaveLength(26);
  expect(screen.queryByRole("button", { name: /Show all/ })).not.toBeInTheDocument();
});

test("expanded past the 200-file bound: says how many more there are", async () => {
  render(
    <RowHarness
      open
      row={toolRow(
        "Glob",
        { pattern: "**" },
        { op: "search", mode: "files", pattern: "**" },
        { text: "Found 250 files", detail: found(fileResult(files(200), 250)) },
      )}
    />,
  );
  await userEvent.click(screen.getByRole("button", { name: "Show all 250 files" }));
  expect(screen.getAllByRole("listitem")).toHaveLength(200);
  expect(screen.getByText("and 50 more")).toBeInTheDocument();
});

test("expanded content search: hits grouped under their file", () => {
  render(
    <RowHarness
      open
      row={toolRow(
        "Grep",
        { pattern: "x", output_mode: "content", "-n": true },
        { op: "search", mode: "content", pattern: "x" },
        {
          text: "/a.ts:3:const x = 1\n/a.ts:9:x++\n/b.ts:1:import x",
          detail: found({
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
          }),
        },
      )}
    />,
  );
  expect(rowToggle()).toHaveTextContent("x · 3 matches");
  expect(screen.getByText("/a.ts")).toBeInTheDocument();
  expect(screen.getByText("3:const x = 1")).toBeInTheDocument();
  expect(screen.getByText("/b.ts")).toBeInTheDocument();
});

test("collapsed count search: matches in files; expanded: each file with its count", () => {
  render(
    <RowHarness
      open
      row={toolRow(
        "Grep",
        { pattern: "retry", output_mode: "count" },
        { op: "search", mode: "count", pattern: "retry" },
        {
          text: "src/a.ts:3\nsrc/b.ts:9\nFound 12 total occurrences across 2 files.",
          detail: found({
            kind: "counts",
            count: 12,
            fileCount: 2,
            files: [
              { file: "src/a.ts", n: 3 },
              { file: "src/b.ts", n: 9 },
            ],
          }),
        },
      )}
    />,
  );
  expect(rowToggle()).toHaveTextContent(/^retry · 12 matches in 2 files$/);
  const items = screen.getAllByRole("listitem");
  expect(items.map((i) => i.textContent)).toEqual(["src/a.ts · 3", "src/b.ts · 9"]);
  expect(screen.queryByText(/Found 12/)).not.toBeInTheDocument();
});

test("expanded content search with context: context lines are marked, matches counted", () => {
  const { container } = render(
    <RowHarness
      open
      row={toolRow(
        "Grep",
        { pattern: "x", output_mode: "content", "-C": 1 },
        { op: "search", mode: "content", pattern: "x" },
        {
          text: "",
          detail: found({
            kind: "content",
            count: 2,
            groups: [
              {
                file: "/a.ts",
                lines: [
                  { text: "2-before", match: false },
                  { text: "3:const x = 1", match: true },
                  { text: "4-after", match: false },
                ],
              },
              { file: "/b.ts", lines: [{ text: "1:import x", match: true }] },
            ],
          }),
        },
      )}
    />,
  );
  expect(rowToggle()).toHaveTextContent("x · 2 matches");
  expect([...container.querySelectorAll("[data-context]")].map((e) => e.textContent)).toEqual([
    "2-before",
    "4-after",
  ]);
  expect(screen.getAllByText("/a.ts")).toHaveLength(1);
});

test("no results read as such", () => {
  render(
    <RowHarness
      open
      row={toolRow(
        "Grep",
        { pattern: "zzz" },
        { op: "search", mode: "files", pattern: "zzz" },
        { text: "No files found", detail: found(fileResult([])) },
      )}
    />,
  );
  expect(rowToggle()).toHaveTextContent(/^zzz · no files$/);
  expect(screen.queryAllByRole("listitem")).toHaveLength(0);
});

test("a Grep row with no parsed result shows the raw text", () => {
  render(
    <RowHarness
      open
      row={toolRow(
        "Grep",
        { pattern: "x" },
        { op: "search", mode: "files", pattern: "x" },
        { text: "some output nobody could parse" },
      )}
    />,
  );
  expect(rowToggle()).toHaveTextContent(/^x$/);
  expect(screen.getByText("some output nobody could parse")).toBeInTheDocument();
});

test("a failed search shows its error output", () => {
  render(
    <RowHarness
      open
      row={toolRow(
        "Grep",
        { pattern: "(" },
        { op: "search", mode: "files", pattern: "(" },
        { text: "regex parse error: unclosed group", isError: true },
      )}
    />,
  );
  expect(rowToggle()).toHaveTextContent(/^\(Failed$/);
  expect(document.querySelector("pre")).toHaveTextContent("regex parse error");
});

test("an unexpected input shape never throws", () => {
  render(
    <RowHarness
      open
      row={toolRow("Glob", null, { op: "search", mode: "files" }, { text: "weird" })}
    />,
  );
  expect(rowToggle()).toBeInTheDocument();
});
