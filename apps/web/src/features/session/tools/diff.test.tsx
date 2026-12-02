import type { Hunk, ToolArgs, ToolDetail } from "@open-factory/shared";
import { fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useRef, useState } from "react";
import { beforeEach, expect, test, vi } from "vitest";
import { resetSeq } from "@/test/session-fixtures";
import type { ToolRow } from "../rows";
import { type StickToBottom, useStickToBottom } from "../stick-to-bottom";
import { ToolCallRow } from "../tool-call-row";
import { toolRow as baseRow } from "./test-row";

beforeEach(() => resetSeq());

/** An edit call and, when `result` is given, its result: `detail` is what the adapter sends. */
function toolRow(
  name: string,
  input: Record<string, unknown>,
  args: ToolArgs,
  result?: { text: string; detail?: ToolDetail },
): ToolRow {
  return baseRow(name, input, args, result);
}

function Harness({ row, open = false }: { row: ToolRow; open?: boolean }) {
  const [expanded, setExpanded] = useState(open);
  return (
    // As in the timeline: `data-row` is on the row's own button, the body is its sibling.
    <div>
      <ToolCallRow
        row={row}
        expanded={expanded}
        onToggle={() => setExpanded((x) => !x)}
        rowProps={{ "data-row": row.key, tabIndex: -1 }}
      />
    </div>
  );
}

const HUNK: Hunk = {
  oldStart: 10,
  oldLines: 3,
  newStart: 10,
  newLines: 4,
  lines: [" keep", "-old b", "+new B", "+new C", " tail"],
};
const PATH = "/work/repo/src/features/session/retry.ts";
/** The edit detail the adapter sends for one file. */
const editDetail = (
  hunks: Hunk[],
  change: "create" | "update" = "update",
  partial?: boolean,
): ToolDetail => ({
  op: "edit",
  files: [{ path: PATH, change, hunks, ...(partial ? { partial: true as const } : {}) }],
});
const edit = (hunks: Hunk[], partial?: boolean) =>
  toolRow(
    "Edit",
    { file_path: PATH, old_string: "x", new_string: "y" },
    { op: "edit", files: [{ path: PATH, change: "update" }] },
    { text: "The file has been updated.", detail: editDetail(hunks, "update", partial) },
  );

/** A created file's one hunk, as the adapter builds it: from line 1, every line added. */
const createHunk = (n: number): Hunk => ({
  oldStart: 0,
  oldLines: 0,
  newStart: 1,
  newLines: n,
  lines: Array.from({ length: n }, (_, i) => `+row ${i + 1}`),
});

/** n context lines starting at `start`. */
const hunkOf = (start: number, n: number): Hunk => ({
  oldStart: start,
  oldLines: n,
  newStart: start,
  newLines: n,
  lines: Array.from({ length: n }, (_, i) => `+line ${start + i}`),
});

/** Each rendered diff line: its gutter number, sign and code. */
const diffLines = () =>
  [...document.querySelectorAll<HTMLElement>("[data-diff-line]")].map((l) => [
    l.querySelector("[data-gutter-number]")?.textContent,
    l.querySelector("[data-sign]")?.textContent,
    l.querySelector("[data-code]")?.textContent,
  ]);

test("collapsed: the path, then +N −M", () => {
  render(<Harness row={edit([HUNK])} />);
  const row = screen.getByRole("button", { expanded: false });
  expect(row).toHaveTextContent(`${PATH} · +2 −1`);
});

test("expanded: one gutter column (new line numbers; old on − lines), signs, code in ink", () => {
  render(<Harness open row={edit([HUNK])} />);
  expect(diffLines()).toEqual([
    ["10", " ", "keep"],
    ["11", "−", "old b"],
    ["11", "+", "new B"],
    ["12", "+", "new C"],
    ["13", " ", "tail"],
  ]);
  const lines = document.querySelectorAll<HTMLElement>("[data-diff-line]");
  expect([...lines].map((l) => l.dataset.diffLine)).toEqual([
    "context",
    "remove",
    "add",
    "add",
    "context",
  ]);
  // No syntax colour: the code is plain text in ink.
  const code = lines[2]?.querySelector("[data-code]") as HTMLElement;
  expect(code.children).toHaveLength(0);
  expect(document.querySelector(".shiki")).toBeNull();
});

test("expanded: code is text, never HTML", () => {
  render(<Harness open row={edit([{ ...HUNK, lines: ["+<img src=x onerror=alert(1)>"] }])} />);
  expect(document.querySelector("img")).toBeNull();
  expect(screen.getByText("<img src=x onerror=alert(1)>")).toBeInTheDocument();
});

test("the first 3 hunks, then Show all N lines", async () => {
  render(<Harness open row={edit([1, 20, 40, 60, 80].map((s) => hunkOf(s, 2)))} />);
  expect(diffLines().map((l) => l[0])).toEqual(["1", "2", "20", "21", "40", "41"]);
  await userEvent.click(screen.getByRole("button", { name: "Show all 10 lines" }));
  expect(diffLines()).toHaveLength(10);
  expect(screen.queryByRole("button", { name: /Show all/ })).toBeNull();
});

test("at most 80 lines, then Show all N lines", () => {
  render(<Harness open row={edit([hunkOf(1, 100)])} />);
  expect(diffLines()).toHaveLength(80);
  expect(screen.getByRole("button", { name: "Show all 100 lines" })).toBeInTheDocument();
});

function InLog({ api, row }: { api: { current?: StickToBottom }; row: ToolRow }) {
  const scroller = useRef<HTMLDivElement>(null);
  const log = useRef<HTMLDivElement>(null);
  api.current = useStickToBottom(scroller, log);
  return (
    <div ref={scroller}>
      <div role="log" ref={log}>
        <Harness open row={row} />
      </div>
    </div>
  );
}

test("Show all anchors its row through the timeline's expandAnchor before it expands", () => {
  vi.stubGlobal("ResizeObserver", undefined);
  try {
    const api: { current?: StickToBottom } = {};
    render(<InLog api={api} row={edit([1, 20, 40, 60].map((s) => hunkOf(s, 2)))} />);
    const expandAnchor = vi.spyOn(api.current as StickToBottom, "expandAnchor");
    let linesWhenAnchored = 0;
    expandAnchor.mockImplementation(() => {
      linesWhenAnchored = diffLines().length;
    });
    fireEvent.click(screen.getByRole("button", { name: "Show all 8 lines" }));
    expect(expandAnchor).toHaveBeenCalledWith(document.querySelector("button[data-row]"));
    expect(linesWhenAnchored).toBe(6);
    expect(diffLines()).toHaveLength(8);
  } finally {
    vi.unstubAllGlobals();
  }
});

test("partial: Diff truncated · show raw output keeps the marker and shows the call's input", async () => {
  render(<Harness open row={edit([HUNK], true)} />);
  const line = screen.getByText(/^Diff truncated/).closest("p");
  expect(line).toHaveTextContent("Diff truncated · show raw output");
  await userEvent.click(screen.getByRole("button", { name: "show raw output" }));
  // The result's text says nothing more; the raw view is the call's input.
  expect(screen.getByText(/"old_string": "x"/)).toBeInTheDocument();
  expect(screen.getByText(/^Diff truncated/)).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "show raw output" })).toBeNull();
  const plates = [...document.querySelectorAll("pre")].map((p) => p.textContent ?? "");
  expect(plates.some((t) => t.includes("new_string"))).toBe(true);
});

test("a create diff counts its lines from hunks", () => {
  render(
    <Harness
      row={toolRow(
        "Write",
        { file_path: "/w/notes.md", content: "a\nb\nc\n" },
        { op: "edit", files: [{ path: "/w/notes.md", change: "create" }] },
        {
          text: "File created successfully at: /w/notes.md",
          detail: {
            op: "edit",
            files: [{ path: "/w/notes.md", change: "create", hunks: [createHunk(3)] }],
          },
        },
      )}
    />,
  );
  expect(screen.getByRole("button", { expanded: false })).toHaveTextContent(
    "/w/notes.md · created · 3 lines",
  );
});

test("a create: 'created · N lines' and the first 20 lines as + lines", async () => {
  render(
    <Harness
      row={toolRow(
        "Write",
        { file_path: "/w/notes.md", content: "x" },
        { op: "edit", files: [{ path: "/w/notes.md", change: "create" }] },
        {
          text: "File created successfully at: /w/notes.md",
          detail: {
            op: "edit",
            files: [{ path: "/w/notes.md", change: "create", hunks: [createHunk(120)] }],
          },
        },
      )}
    />,
  );
  const row = screen.getByRole("button", { expanded: false });
  expect(row).toHaveTextContent("/w/notes.md · created · 120 lines");
  expect(within(row).getByText("created · 120 lines")).toBeInTheDocument();
  await userEvent.click(row);
  const lines = diffLines();
  expect(lines).toHaveLength(20);
  expect(lines[0]).toEqual(["1", "+", "row 1"]);
  expect(lines[19]).toEqual(["20", "+", "row 20"]);
  expect(screen.getByRole("button", { name: "Show all 120 lines" })).toBeInTheDocument();
});

test("MultiEdit and a Write update render their hunks the same way", () => {
  render(
    <>
      <Harness
        open
        row={toolRow(
          "MultiEdit",
          { file_path: "/a.ts", edits: [] },
          { op: "edit", files: [{ path: "/a.ts", change: "update" }] },
          { text: "ok", detail: editDetail([HUNK]) },
        )}
      />
      <Harness
        open
        row={toolRow(
          "Write",
          { file_path: "/b.ts", content: "x" },
          { op: "edit", files: [{ path: "/b.ts", change: "create" }] },
          { text: "ok", detail: editDetail([HUNK]) },
        )}
      />
    </>,
  );
  expect(diffLines()).toHaveLength(10);
  expect(screen.getAllByText("+2 −1")).toHaveLength(2);
});

test("no detail (an older row, or no result yet): today's row", () => {
  render(
    <Harness
      open
      row={toolRow(
        "Edit",
        { file_path: "/a.ts" },
        { op: "edit", files: [{ path: "/a.ts", change: "update" }] },
        { text: "done" },
      )}
    />,
  );
  const row = screen.getByRole("button", { expanded: true });
  expect(within(row).getByText("Edit")).toBeInTheDocument();
  expect(document.querySelector("[data-diff]")).toBeNull();
  expect([...document.querySelectorAll("pre")].map((p) => p.textContent)).toEqual([
    JSON.stringify({ file_path: "/a.ts" }, null, 2),
    "done",
  ]);
});

test("the diff plate is a labelled, focusable group; changed lines say added or removed", () => {
  render(<Harness open row={edit([HUNK])} />);
  const plate = screen.getByRole("group", { name: "Changes to retry.ts" });
  expect(plate).toHaveAttribute("tabindex", "0");
  const lines = [...document.querySelectorAll<HTMLElement>("[data-diff-line]")];
  expect(lines.map((l) => l.querySelector(".sr-only")?.textContent ?? null)).toEqual([
    null,
    "removed",
    "added",
    "added",
    null,
  ]);
  expect(lines[1]?.querySelector("[data-sign]")).toHaveAttribute("aria-hidden", "true");
});

test("diff code drops control and bidi override characters", () => {
  render(<Harness open row={edit([{ ...HUNK, lines: ["+ok\u202e;evil\u001b"] }])} />);
  expect(document.querySelector("[data-code]")?.textContent).toBe("ok;evil");
});

test("a create whose hunk was cut says N+ lines", () => {
  render(
    <Harness
      row={toolRow(
        "Write",
        { file_path: "/w/big.txt", content: "a\nb\nc" },
        { op: "edit", files: [{ path: "/w/big.txt", change: "create" }] },
        {
          text: "ok",
          detail: {
            op: "edit",
            files: [
              { path: "/w/big.txt", change: "create", hunks: [createHunk(3)], partial: true },
            ],
          },
        },
      )}
    />,
  );
  expect(screen.getByText("created · 3+ lines")).toBeInTheDocument();
});

test("an edit of several files names the first and counts the rest", () => {
  render(
    <Harness
      row={toolRow(
        "Edit",
        {},
        { op: "edit", files: [{ path: "", change: "update" }] },
        {
          text: "ok",
          detail: {
            op: "edit",
            files: [
              { path: "/a.ts", change: "update", hunks: [HUNK] },
              { path: "/b.ts", change: "update", hunks: [HUNK] },
            ],
          },
        },
      )}
    />,
  );
  expect(screen.getByRole("button", { expanded: false })).toHaveTextContent(
    "/a.ts +1 more · +4 −2",
  );
});

test("collapsed: the path keeps its file name's end (its extension) when even that is too wide", () => {
  render(<Harness row={edit([HUNK])} />);
  // The path's two halves: the head, then the last segment.
  const tail = [...document.querySelectorAll("span[aria-hidden=true]")]
    .filter((e) => e.textContent?.startsWith("/"))
    .at(-1);
  expect(tail).toHaveAttribute("dir", "rtl");
});
