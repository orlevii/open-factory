import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, expect, test } from "vitest";
import { resetSeq } from "@/test/session-fixtures";
import { RowHarness, rowToggle, toolRow } from "./test-row";

beforeEach(() => resetSeq());

const files = (n: number) => Array.from({ length: n }, (_, i) => `/work/app/src/f${i + 1}.ts`);

test("collapsed Grep: pattern in path · 6 files, from Found N files", () => {
  render(
    <RowHarness
      row={toolRow(
        "Grep",
        { pattern: "retryCount", path: "apps/web" },
        { content: `Found 6 files\n${files(6).join("\n")}` },
      )}
    />,
  );
  expect(rowToggle()).toHaveTextContent(/^retryCount in apps\/web · 6 files$/);
});

test("collapsed Glob without a path: pattern · N files, from the line count", () => {
  render(
    <RowHarness row={toolRow("Glob", { pattern: "**/*.tsx" }, { content: files(3).join("\n") })} />,
  );
  expect(rowToggle()).toHaveTextContent(/^\*\*\/\*\.tsx · 3 files$/);
});

test("collapsed while running: the pattern alone", () => {
  render(<RowHarness row={toolRow("Grep", { pattern: "todo", path: "src" })} />);
  expect(rowToggle()).toHaveTextContent(/^todo in srcRunning$/);
});

test("expanded: the first 20 files as rows, then Show all N files in place", async () => {
  const content = `Found 26 files\n${files(26).join("\n")}`;
  render(<RowHarness open row={toolRow("Grep", { pattern: "x" }, { content })} />);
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
  const content = `Found 250 files\n${files(250).join("\n")}`;
  render(<RowHarness open row={toolRow("Glob", { pattern: "**" }, { content })} />);
  await userEvent.click(screen.getByRole("button", { name: "Show all 250 files" }));
  expect(screen.getAllByRole("listitem")).toHaveLength(200);
  expect(screen.getByText("and 50 more")).toBeInTheDocument();
});

test("expanded content search: hits grouped under their file", () => {
  const content = "/a.ts:3:const x = 1\n/a.ts:9:x++\n/b.ts:1:import x";
  render(
    <RowHarness
      open
      row={toolRow("Grep", { pattern: "x", output_mode: "content", "-n": true }, { content })}
    />,
  );
  expect(rowToggle()).toHaveTextContent("x · 3 matches");
  expect(screen.getByText("/a.ts")).toBeInTheDocument();
  expect(screen.getByText("3:const x = 1")).toBeInTheDocument();
  expect(screen.getByText("/b.ts")).toBeInTheDocument();
});

test("collapsed count search: matches in files; expanded: each file with its count", () => {
  const content = "src/a.ts:3\nsrc/b.ts:9\nFound 12 total occurrences across 2 files.";
  render(
    <RowHarness
      open
      row={toolRow("Grep", { pattern: "retry", output_mode: "count" }, { content })}
    />,
  );
  expect(rowToggle()).toHaveTextContent(/^retry · 12 matches in 2 files$/);
  const items = screen.getAllByRole("listitem");
  expect(items.map((i) => i.textContent)).toEqual(["src/a.ts · 3", "src/b.ts · 9"]);
  expect(screen.queryByText(/Found 12/)).not.toBeInTheDocument();
});

test("expanded content search with context: context lines are marked, matches counted", () => {
  const content = "/a.ts-2-before\n/a.ts:3:const x = 1\n/a.ts-4-after\n--\n/b.ts:1:import x";
  const { container } = render(
    <RowHarness
      open
      row={toolRow("Grep", { pattern: "x", output_mode: "content", "-C": 1 }, { content })}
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
    <RowHarness open row={toolRow("Grep", { pattern: "zzz" }, { content: "No files found" })} />,
  );
  expect(rowToggle()).toHaveTextContent(/^zzz · no files$/);
  expect(screen.queryAllByRole("listitem")).toHaveLength(0);
});

test("a failed search shows its error output", () => {
  render(
    <RowHarness
      open
      row={toolRow(
        "Grep",
        { pattern: "(" },
        { content: "regex parse error: unclosed group", isError: true },
      )}
    />,
  );
  expect(rowToggle()).toHaveTextContent(/^\(Failed$/);
  expect(document.querySelector("pre")).toHaveTextContent("regex parse error");
});

test("an unexpected input shape never throws", () => {
  render(<RowHarness open row={toolRow("Glob", null, { content: "weird" })} />);
  expect(rowToggle()).toBeInTheDocument();
});
