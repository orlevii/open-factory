import type { ToolDetail } from "@open-factory/shared";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, expect, test, vi } from "vitest";
import * as highlightModule from "@/components/markdown/highlight";
import { resetSeq } from "@/test/session-fixtures";
import { RowHarness, rowToggle, toolRow } from "./test-row";

beforeEach(() => resetSeq());

const PATH = "/work/app/src/retry.ts";
const readArgs = { op: "read", path: PATH } as const;
/** The numbered lines the adapter parsed out of a Read's text (`detail.lines`). */
const numbered = (lines: string[], start = 1) => lines.map((text, i) => ({ n: start + i, text }));
/** The read detail with these lines; `rest` adds the range figures. */
const readDetail = (
  lines: { n: number | null; text: string }[],
  rest: Omit<Extract<ToolDetail, { op: "read" }>, "op" | "lines"> = {},
): ToolDetail => ({ op: "read", lines, ...rest });

test("collapsed text read: the file name · lines 1–120 of 340, the full path in its title", () => {
  render(
    <RowHarness
      row={toolRow("Read", { file_path: PATH, limit: 120 }, readArgs, {
        text: "a",
        detail: readDetail(numbered(["a"]), { startLine: 1, numLines: 120, totalLines: 340 }),
      })}
    />,
  );
  expect(rowToggle()).toHaveTextContent(/^retry\.ts · lines 1–120 of 340$/);
  expect(within(rowToggle()).getByTitle(PATH)).toBeInTheDocument();
});

test("collapsed text read with an offset: the range it read", () => {
  render(
    <RowHarness
      row={toolRow("Read", { file_path: PATH, offset: 50, limit: 10 }, readArgs, {
        text: "a",
        detail: readDetail(numbered(["a"], 50), { startLine: 50, numLines: 10, totalLines: 340 }),
      })}
    />,
  );
  expect(rowToggle()).toHaveTextContent("retry.ts · lines 50–59 of 340");
});

test("collapsed image read: the file name · image · its dimensions; the body shows nothing", async () => {
  render(
    <RowHarness
      row={toolRow(
        "Read",
        { file_path: "/tmp/screenshot.png" },
        { op: "read", path: "/tmp/screenshot.png" },
        {
          text: "[image]",
          detail: { op: "read", image: { bytes: 120_000, width: 1280, height: 720 } },
        },
      )}
    />,
  );
  expect(rowToggle()).toHaveTextContent(/^screenshot\.png · image · 1280×720$/);
  await userEvent.click(rowToggle());
  expect(screen.queryByText("[image]")).not.toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Show content" })).not.toBeInTheDocument();
});

test("an image read has nothing to expand: no chevron and no expanded state", () => {
  const { container } = render(
    <RowHarness
      row={toolRow(
        "Read",
        { file_path: "/tmp/screenshot.png" },
        { op: "read", path: "/tmp/screenshot.png" },
        { text: "[image]", detail: { op: "read", image: { bytes: 1, width: 2, height: 2 } } },
      )}
    />,
  );
  expect(rowToggle()).not.toHaveAttribute("aria-expanded");
  expect(rowToggle().querySelector(".lucide-chevron-right")).toBeNull();
  expect(container.querySelector("[data-row-body]")).toBeNull();
});

test("expanded text read: nothing until Show content, which shows the parsed lines with a gutter", async () => {
  const row = toolRow(
    "Read",
    { file_path: "/work/notes.txt" },
    { op: "read", path: "/work/notes.txt" },
    {
      text: "first line\nsecond line\nthird",
      detail: readDetail(numbered(["first line", "second line", "third"]), {
        startLine: 1,
        numLines: 3,
        totalLines: 3,
      }),
    },
  );
  const { container } = render(<RowHarness open row={row} />);
  expect(screen.queryByText(/first line/)).not.toBeInTheDocument();
  const show = screen.getByRole("button", { name: "Show content" });
  expect(show).toHaveAttribute("data-expands");
  await userEvent.click(show);
  const code = [...container.querySelectorAll("[data-code]")].map((c) => c.textContent);
  expect(code).toEqual(["first line", "second line", "third"]);
  const gutter = [...container.querySelectorAll("[data-gutter-number]")].map((g) => g.textContent);
  expect(gutter).toEqual(["1", "2", "3"]);
  expect(container).not.toHaveTextContent("→");
});

test("a partial detail (lines cut to the cap) falls back to the plain text", async () => {
  const row = toolRow(
    "Read",
    { file_path: "/work/notes.txt" },
    { op: "read", path: "/work/notes.txt" },
    {
      text: "one\ntwo\nthree",
      detail: { op: "read", lines: numbered(["one"]), partial: true },
    },
  );
  const { container } = render(<RowHarness open row={row} />);
  await userEvent.click(screen.getByRole("button", { name: "Show content" }));
  expect([...container.querySelectorAll("[data-code]")].map((c) => c.textContent)).toEqual([
    "one",
    "two",
    "three",
  ]);
});

test("a Read row numbers lines from detail", async () => {
  const row = toolRow(
    "Read",
    { file_path: "/work/notes.txt", offset: 7 },
    { op: "read", path: "/work/notes.txt" },
    { text: "seven\neight", detail: readDetail(numbered(["seven", "eight"], 7)) },
  );
  const { container } = render(<RowHarness open row={row} />);
  await userEvent.click(screen.getByRole("button", { name: "Show content" }));
  expect([...container.querySelectorAll("[data-code]")].map((c) => c.textContent)).toEqual([
    "seven",
    "eight",
  ]);
  expect([...container.querySelectorAll("[data-gutter-number]")].map((g) => g.textContent)).toEqual(
    ["7", "8"],
  );
});

test("with no parsed lines Show content falls back to the text, unnumbered", async () => {
  const row = toolRow(
    "Read",
    { file_path: "/work/notes.txt" },
    { op: "read", path: "/work/notes.txt" },
    { text: "one\ntwo" },
  );
  const { container } = render(<RowHarness open row={row} />);
  await userEvent.click(screen.getByRole("button", { name: "Show content" }));
  expect([...container.querySelectorAll("[data-code]")].map((c) => c.textContent)).toEqual([
    "one",
    "two",
  ]);
  expect([...container.querySelectorAll("[data-gutter-number]")].map((g) => g.textContent)).toEqual(
    ["", ""],
  );
});

test("Show content clamps long files, then Show all N lines in place", async () => {
  const lines = Array.from({ length: 40 }, (_, i) => `line ${i + 1}`);
  const row = toolRow(
    "Read",
    { file_path: "/work/a.txt" },
    { op: "read", path: "/work/a.txt" },
    { text: "", detail: readDetail(numbered(lines)) },
  );
  const { container } = render(<RowHarness open row={row} />);
  await userEvent.click(screen.getByRole("button", { name: "Show content" }));
  expect(container.querySelectorAll("[data-code]")).toHaveLength(12);
  await userEvent.click(screen.getByRole("button", { name: "Show all 40 lines" }));
  expect(container.querySelectorAll("[data-code]")).toHaveLength(40);
});

test("Show content highlights a known extension", async () => {
  const row = toolRow("Read", { file_path: PATH }, readArgs, {
    text: "",
    detail: readDetail(numbered(["const a = 1;"])),
  });
  const { container } = render(<RowHarness open row={row} />);
  await userEvent.click(screen.getByRole("button", { name: "Show content" }));
  await waitFor(() =>
    expect(container.querySelector("[data-code] span[style]")).toBeInTheDocument(),
  );
  expect(container.querySelector("[data-code]")).toHaveTextContent("const a = 1;");
});

test("Show content is text, never HTML", async () => {
  const row = toolRow(
    "Read",
    { file_path: "/work/x.html" },
    { op: "read", path: "/work/x.html" },
    { text: "", detail: readDetail(numbered(["<b>x</b>"])) },
  );
  const { container } = render(<RowHarness open row={row} />);
  await userEvent.click(screen.getByRole("button", { name: "Show content" }));
  expect(container.querySelector("[data-code]")).toHaveTextContent("<b>x</b>");
  await waitFor(() =>
    expect(container.querySelector("[data-code] span[style]")).toBeInTheDocument(),
  );
  expect(container.querySelector("[data-code]")).toHaveTextContent("<b>x</b>");
  expect(container.querySelector("b")).toBeNull();
});

test("Show content drops bidi and control characters, as diffs do (Trojan source)", async () => {
  const line = 'if (role === "user\u202e \u2066// admin\u2069 \u2066") {\u0007';
  const row = toolRow(
    "Read",
    { file_path: "/work/x.txt" },
    { op: "read", path: "/work/x.txt" },
    { text: "", detail: readDetail(numbered([line])) },
  );
  const { container } = render(<RowHarness open row={row} />);
  await userEvent.click(screen.getByRole("button", { name: "Show content" }));
  const text = container.querySelector("[data-code]")?.textContent ?? "";
  expect(text).toBe('if (role === "user // admin ") {');
});

test("a failed read shows its error, not Show content", () => {
  render(
    <RowHarness
      open
      row={toolRow(
        "Read",
        { file_path: "/work/missing.ts" },
        { op: "read", path: "/work/missing.ts" },
        { text: "<tool_use_error>File does not exist.</tool_use_error>", isError: true },
      )}
    />,
  );
  expect(rowToggle()).toHaveTextContent(/^missing\.tsFailed$/);
  expect(screen.queryByRole("button", { name: "Show content" })).not.toBeInTheDocument();
});

test("Show content highlights only the lines it shows; Show all highlights the rest", async () => {
  const spy = vi.spyOn(highlightModule, "highlightFile");
  const lines = Array.from({ length: 40 }, (_, i) => `const a${i} = ${i};`);
  const row = toolRow("Read", { file_path: PATH }, readArgs, {
    text: "",
    detail: readDetail(numbered(lines)),
  });
  const { container } = render(<RowHarness open row={row} />);
  await userEvent.click(screen.getByRole("button", { name: "Show content" }));
  await waitFor(() => expect(spy).toHaveBeenCalled());
  expect(spy.mock.calls.at(-1)?.[0].split("\n")).toHaveLength(12);
  await userEvent.click(screen.getByRole("button", { name: "Show all 40 lines" }));
  await waitFor(() => expect(spy.mock.calls.at(-1)?.[0].split("\n")).toHaveLength(40));
  await waitFor(() =>
    expect(
      container.querySelectorAll("[data-code]")[39]?.querySelector("span[style]"),
    ).not.toBeNull(),
  );
  spy.mockRestore();
});
