import { act, render } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { BlockMarkdown } from "./block-markdown";
import { highlightCache } from "./highlight-cache";
import { splitBlocks } from "./split-blocks";
import { prepareTail } from "./stream-tail";

const calls = vi.hoisted(() => [] as string[]);
const warm = vi.hoisted(() => ({ count: 0 }));
vi.mock("./highlight", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./highlight")>()),
  warmHighlighter: () => {
    warm.count++;
  },
  highlight: async (code: string) => {
    calls.push(code);
    return `<pre class="shiki"><code>${code}</code></pre>`;
  },
}));

beforeEach(() => {
  calls.length = 0;
  warm.count = 0;
  highlightCache.clear();
  vi.useFakeTimers();
});
afterEach(() => vi.useRealTimers());

/** `useId` values differ between mounts; everything else must match. */
const html = (el: Element) => el.innerHTML.replace(/_r_[a-z0-9]+_|«[^»]*»|:r[a-z0-9]+:/gi, "ID");

/** Streams `text` into a live BlockMarkdown in `steps` chunks, lets the throttle settle, and returns
 *  the live DOM next to the persisted rendering of the same text. */
function stream(text: string, steps = 8) {
  const live = render(<BlockMarkdown text="" live />);
  for (let i = 1; i <= steps; i++) {
    const upTo = Math.ceil((text.length * i) / steps);
    live.rerender(<BlockMarkdown text={text.slice(0, upTo)} live />);
    act(() => {
      vi.advanceTimersByTime(40);
    });
  }
  act(() => {
    vi.advanceTimersByTime(300);
  });
  const saved = render(<BlockMarkdown text={text} />);
  return { live: html(live.container), saved: html(saved.container), liveR: live };
}

test("one container holds every block, with no prose wrapper per block", () => {
  const { container } = render(<BlockMarkdown text={"# Title\n\nOne\n\nTwo"} />);
  expect(container.querySelectorAll(".prose-bwn")).toHaveLength(1);
  expect(container.querySelectorAll(".prose-bwn > h1, .prose-bwn > p")).toHaveLength(3);
  // One shared new-tab note.
  expect(container.querySelectorAll("[hidden]")).toHaveLength(1);
});

test("live and saved renderings of a loose list are the same DOM", () => {
  const r = stream("Steps:\n\n- one\n\n- two\n\n  more two\n\n- three\n\nDone.");
  expect(r.live).toBe(r.saved);
});

test("live and saved renderings of a 6 KB table are the same DOM", () => {
  const rows = Array.from({ length: 300 }, (_, i) => `| row ${i} | value ${i} |`).join("\n");
  const text = `| name | value |\n| --- | --- |\n${rows}`;
  expect(text.length).toBeGreaterThan(6000);
  const r = stream(text);
  expect(r.live).toBe(r.saved);
  expect(r.liveR.container.querySelectorAll("table")).toHaveLength(1);
});

test("live and saved renderings of a 6 KB list are the same DOM", () => {
  const text = Array.from({ length: 400 }, (_, i) => `- item number ${i}`).join("\n");
  expect(text.length).toBeGreaterThan(6000);
  const r = stream(text);
  expect(r.live).toBe(r.saved);
  expect(r.liveR.container.querySelectorAll("ul")).toHaveLength(1);
});

test("live and saved renderings of a 64 KB paragraph are the same DOM", () => {
  const text = "word ".repeat(13_000).trim();
  expect(text.length).toBeGreaterThan(64_000);
  const r = stream(text, 20);
  expect(r.live).toBe(r.saved);
  expect(r.liveR.container.querySelectorAll("p")).toHaveLength(1);
});

test("an open block over 4 KB re-parses at most every 250ms", () => {
  const base = "word ".repeat(1000);
  const { container, rerender } = render(<BlockMarkdown text={base} live />);
  const words = () => (container.textContent?.split("word").length ?? 1) - 1;
  act(() => {
    vi.advanceTimersByTime(300);
  });
  expect(words()).toBe(1000);
  // The first change after a quiet spell shows on the next tick...
  rerender(<BlockMarkdown text={`${base}word `} live />);
  act(() => {
    vi.advanceTimersByTime(1);
  });
  expect(words()).toBe(1001);
  // ...the next one waits out the 250ms since the last parse.
  rerender(<BlockMarkdown text={`${base}word word `} live />);
  act(() => {
    vi.advanceTimersByTime(100);
  });
  expect(words()).toBe(1001);
  act(() => {
    vi.advanceTimersByTime(150);
  });
  expect(words()).toBe(1002);
});

test("the tail never shows raw syntax: an open fence renders plain code", () => {
  const { container } = render(<BlockMarkdown text={"Look:\n\n```ts\nconst a"} live />);
  expect(container.querySelector("pre > code")).toHaveTextContent("const a");
  expect(container.textContent).not.toContain("```");
  const half = render(<BlockMarkdown text={"This is **bold"} live />);
  expect(half.container.querySelector("strong")).toHaveTextContent("bold");
});

test("a streamed fence calls highlight exactly once, after it closes", async () => {
  const full = "Here:\n\n```ts\nconst a = 1;\nconst b = 2;\n```\n\nDone.";
  const { container, rerender } = render(<BlockMarkdown text="" live />);
  for (let i = 1; i <= full.length; i++) {
    rerender(<BlockMarkdown text={full.slice(0, i)} live />);
    if (full.slice(0, i).endsWith("```")) expect(calls).toEqual([]);
  }
  await act(async () => {
    await vi.runAllTimersAsync();
  });
  rerender(<BlockMarkdown text={full} />);
  await act(async () => {
    await vi.runAllTimersAsync();
  });
  expect(calls).toEqual(["const a = 1;\nconst b = 2;"]);
  expect(container.querySelector("pre.shiki")).toHaveTextContent("const a = 1;");
});

// Fix round 1 (review-group-c).
/** Live equals saved for `text` streamed one character at a time, at every prefix the tail leaves
 *  as it is (nothing held or closed), and at the end. */
function streamEachChar(text: string) {
  const live = render(<BlockMarkdown text="" live />);
  let compared = 0;
  for (let i = 1; i <= text.length; i++) {
    const prefix = text.slice(0, i);
    live.rerender(<BlockMarkdown text={prefix} live />);
    const blocks = splitBlocks(prefix).blocks;
    const last = blocks.at(-1) ?? "";
    const t = prepareTail(last, /\n\s*$/.test(prefix));
    if (t.kind !== "markdown" || t.source !== last) continue;
    const saved = render(<BlockMarkdown text={prefix} />);
    expect(html(live.container), JSON.stringify(prefix)).toBe(html(saved.container));
    saved.unmount();
    compared++;
  }
  const saved = render(<BlockMarkdown text={text} />);
  expect(html(live.container)).toBe(html(saved.container));
  return compared;
}

test("streamed one character at a time, a numbered list splits as the saved text does (I1)", () => {
  expect(streamEachChar("1. a\n\n2. b")).toBeGreaterThan(3);
  expect(
    streamEachChar("1. **Foo**\n\n   text one\n\n2. **Bar**\n\n   text two\n\nDone."),
  ).toBeGreaterThan(10);
});

test("prose starting with a backtick, a tilde or holding a pipe shows while it streams (I2)", () => {
  for (const line of [
    "`foo` is the function that does the thing",
    "~5 minutes later the build passed",
    "Use a | b to pipe output somewhere",
  ]) {
    const { container, unmount } = render(<BlockMarkdown text={`Intro.\n\n${line}`} live />);
    expect(container.textContent).toContain(line.replaceAll("`", ""));
    unmount();
  }
});

test("a closed fence at the end of a live block highlights without waiting for the next block (I2)", async () => {
  const { container } = render(<BlockMarkdown text={"Here:\n\n```ts\nconst a = 1;\n```\n"} live />);
  await act(async () => {
    await vi.runAllTimersAsync();
  });
  expect(calls).toEqual(["const a = 1;"]);
  expect(container.querySelector("pre.shiki")).not.toBeNull();
});

test("the lead paragraph keeps its element when a fence opens and closes (M4)", () => {
  const { container, rerender } = render(<BlockMarkdown text={"Here it is:\n``"} live />);
  const p = container.querySelector("p");
  expect(p).toHaveTextContent("Here it is:");
  rerender(<BlockMarkdown text={"Here it is:\n```ts\nconst a"} live />);
  expect(container.querySelector("p")).toBe(p);
  rerender(<BlockMarkdown text={"Here it is:\n```ts\nconst a\n```\n"} live />);
  expect(container.querySelector("p")).toBe(p);
});

test("BlockMarkdown never warms the highlighter itself (the session view does, when it opens)", () => {
  const saved = render(<BlockMarkdown text={"Done.\n\n```ts\nconst a = 1;\n```"} />);
  saved.unmount();
  const live = render(<BlockMarkdown text="Hel" live />);
  live.rerender(<BlockMarkdown text="Hello" live />);
  expect(warm.count).toBe(0);
});

// T-10: single newlines are line breaks and setext headings are off, in the stream as in the saved text.
const LINE_BREAKS = [
  "line one\nline two\nline three",
  "",
  "- a\n- b",
  "",
  "Status so far\n---\nNothing blocked yet.\nSecond line.",
  "",
  "Title\n===\nnot a heading",
  "",
  "> quoted one\n> quoted two",
  "",
  "| a | b |\n|---|---|\n| 1 | 2 |",
  "",
  "```sh\npnpm test\npnpm build\n```",
  "",
  "# Heading\nDone.",
].join("\n");

test("line breaks: live and saved renderings are the same DOM", () => {
  const r = stream(LINE_BREAKS);
  expect(r.live).toBe(r.saved);
  const saved = render(<BlockMarkdown text={LINE_BREAKS} />).container;
  // The one container that holds every block.
  const prose = saved.firstElementChild as Element;
  expect([...prose.children].map((c) => c.tagName.toLowerCase())).toEqual([
    "p", // line one<br>line two<br>line three
    "ul",
    "p", // Status so far
    "hr",
    "p", // Nothing blocked yet.<br>Second line.
    "p", // Title<br>===<br>not a heading
    "blockquote",
    "div", // the table's scroll box
    "div", // the code block's plate, holding its <pre>
    "h1",
    "p",
  ]);
  expect(prose.children[0]?.querySelectorAll("br")).toHaveLength(2);
  expect(prose.children[8]?.querySelector("pre")).toHaveTextContent("pnpm test pnpm build");
  expect(prose.querySelector("pre br")).toBeNull();
  expect(prose.querySelector("ul br")).toBeNull();
});

test("line breaks: streamed one character at a time, every shown prefix matches its saved text", () => {
  expect(streamEachChar("Plan:\nfirst\nsecond\n---\nafter\n===\nend")).toBeGreaterThan(10);
});

test("a growing === line is never held back: it is text, and shows as it arrives", () => {
  const live = render(<BlockMarkdown text={"Title\n="} live />);
  expect(live.container.querySelector("p")).toHaveTextContent("Title =");
  live.rerender(<BlockMarkdown text={"Title\n==="} live />);
  expect(live.container.querySelector("p")).toHaveTextContent("Title ===");
  expect(live.container.querySelector("h1, h2")).toBeNull();
});
