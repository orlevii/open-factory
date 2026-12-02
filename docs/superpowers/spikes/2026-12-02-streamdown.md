# Spike: Streamdown in place of our streaming markdown

Date: 2026-12-02. Base: `fix/markdown-newlines` (PR #254). Streamdown tested: **2.8.1** (latest stable on npm; pinned exactly). No `@streamdown/*` plugin packages installed: our own Shiki `CodeBlock` and `MermaidBlock` are passed in as components.

## Answer: don't migrate (not as a drop-in replacement)

Streamdown can be made to meet every hard requirement. In this spike all of them held: no raw HTML, no image loads, our link rules, mentions and bidi per block. But it is not "at least as good" for us:

- It trades about 280 lines of our code for a **+116 KB gzip** session chunk (+3.6% of the whole build).
- It **regresses streaming frames**: flashes of raw `|` table rows, empty bullets for a lone `-`, raw backticks.
- It breaks the **live == saved** invariant for single-newline text with `===`. Its block splitter (`marked`) disagrees with our setext-off parsing.
- It adds a wrapper div and restyles elements, so our `.prose-of > …` CSS and tests would need work.
- We would still own about 60 lines of glue and most of the hard-requirement code.

Revisit if Streamdown lets us supply our own block splitter, or if the in-house tail logic becomes a maintenance burden. The simpler alternative is to adopt `remend` alone (Streamdown's incomplete-markdown completer, a separate package). It would only replace the "close unclosed marks" half of `stream-tail.ts`. **Not tried; unverified.**

## Evidence

| Area | Ours (base) | Streamdown 2.8.1 |
|---|---|---|
| **Tests** | all pass | 9 of 16 `block-markdown.test` fail (with the removed `stream-tail.ts` restored as the tests' oracle; otherwise the file does not load); 2 of 32 `timeline-perf` fail; `markdown.test` and `split-blocks.test` pass (they don't touch the replaced code). See classification below. |
| **Lines** (non-test) | `block-markdown.tsx` 135 + `stream-tail.ts` 230 | `block-markdown.tsx` 81 (+60 / −110) and `stream-tail.ts` deleted; `markdown.tsx` +4/−4 (exports). **Net −284.** `split-blocks.ts` stays: `clampSource`/`longestFence` are used by `message-block.tsx`; `splitBlocks()` is now dead (~85 lines, not removed). |
| **Lines** (test) | `stream-tail.test.ts` 191 | Deleted (tied to the removed file). `block-markdown.test.tsx` (263) would need a rewrite: it imports `stream-tail`. Not done. |
| **Bundle** (`pnpm -F web build`, gzip) | entry `index` 79,870 B; total JS+CSS 3,231,751 B | entry 79,998 B (+128 B); total 3,347,417 B (**+115,666 B, +3.6%**). The growth sits in the session chunk (`agent-layout`: 27.6 KB → 141.4 KB gzip), not the entry. Streamdown pulls in `marked`, `rehype-raw` (parse5), `rehype-sanitize`, `rehype-harden`, `remend` and more, even though we replace its plugins. We still ship `react-markdown` too, because `Markdown` (task bodies, comments) is unchanged. |
| **Render counts** | `timeline-perf`: 32/32 | 30/32. The two failures assert `count.markdown`, a counter on **our** `Markdown` component that Streamdown never calls (0 instead of 1 / 10). That is a test tied to our implementation, not a regression. The other 30 pass, including all row-level render counts. Streaming a 60-paragraph reply in 8-char chunks (578 frames), I counted DOM mutations inside already-completed blocks: **0 for both** (865 total mutations for ours, 918 for Streamdown). Streamdown does not re-render finished blocks. |
| **Security** (`<img onerror>`, `<script>`, `<iframe>`, `javascript:` / `JaVaScRiPt:` / `data:` / `//host` links, `![](https://…)`, raw `<a onclick>`; static and live) | inert | **identical.** 0 `img`/`script`/`iframe`/`[onerror]`/`[onclick]` elements and 0 `javascript:`/`data:`/`//` hrefs. The only anchor is the images-as-link `https://e.com/a.png`. 4 links became inert `<span data-inert-link>`. The raw tags show as escaped text, as today. This holds because our `rehypePlugins`/`remarkPlugins` **replace** Streamdown's defaults (raw, sanitize and harden are gone) and our `a` renderer applies `safeHref`. |
| **Streaming** (frames fed 4 chars at a time) | held lines, closed marks | Mostly equivalent; **worse on tables, lists and fences, better on links.** Details below. |

## Hard requirements

| Requirement | Result |
|---|---|
| No raw HTML | holds. Passing `rehypePlugins` replaces the defaults. |
| No image loads | holds (our `imagesAsLinks` rehype step). |
| `safeHref` | holds (our `a` component). |
| Untrusted mermaid as code | holds; `makeComponents(…, untrusted)` is reused. The streaming session never passed `untrusted=true`, so nothing changed. |
| Mentions | holds. `of-mention` reaches our component (checked with a stubbed chip, since the real one needs a QueryClient). |
| Bidi per block | holds via our `dir="auto"` on p/li/h*/blockquote. **Do not** also pass Streamdown's `dir="auto"`: in streaming mode it wraps every block in `<div dir=ltr style="display:contents">`, and in static mode it forces `dir="ltr"`. |
| #254 newline/setext behaviour | holds in **rendering** (remark-breaks and `noSetextHeadings` pass through). It fails in **block splitting** (see below). |

## Test failures, classified

`block-markdown.test.tsx` was run with the removed `stream-tail.ts` temporarily restored. The tests use it as an oracle, so the file would not even load otherwise. 7 of 16 pass, 9 fail. Two `timeline-perf` failures come on top.

**Real behaviour differences**

- `…live == saved (line breaks)` and the `streamEachChar` line-break test: for `Title\n===\nnot a heading`, the live frame renders `<p>Title<br>===</p><p>not a heading</p>` but the saved text renders one paragraph. Streamdown splits blocks with `marked`, which treats `===` as a setext underline. This is the one hard-requirement-adjacent failure. The `---` handling inside a paragraph also relies on this and is fragile.
- `numbered list splits as saved text does (I1)`: live and saved DOM differ at the prefix `1. a\n\n2`. The cause was not isolated (**unverified**); Streamdown does not hold a lone marker line.
- `the tail never shows raw syntax`: half-bold `**bold` renders `<span>`, not `<strong>`. Streamdown's default `strong` is a styled span. Fixable by overriding `strong`.
- `a streamed fence calls highlight exactly once, after it closes`: Streamdown treats "```" as closed before its newline, so highlight runs one frame earlier, on the complete code. Minor.
- `an open block over 4 KB re-parses at most every 250ms`: Streamdown has no tail throttle; it re-parses the open block every frame. This is a missing feature, a real perf risk on huge single blocks (e.g. a 64 KB paragraph).
- `one container holds every block … .prose-of > h1, > p` (0 of 3 matched): Streamdown adds its own wrapper `<div class="space-y-4 whitespace-normal …">` inside `.prose-of`. It also gives `ul`, `ol`, `hr`, `th` and `td` Tailwind classes and `data-streamdown` attributes. Our CSS (`> *` and first/last-child margin rules) would need rework, or we would override every element.

**Tied to our implementation / cosmetic**

- `live == saved` for the 6 KB table: the only difference is `data-sd-caret-hidden`, an attribute `isAnimating` adds on the last block.
- `live == saved` (loose list, 6 KB list): static mode emits `\n` text nodes between blocks and streaming mode does not. Identical after whitespace normalisation.
- `timeline-perf` ×2 (`count.markdown`): the counter wraps our `Markdown` component.
- `stream-tail.test.ts` (18 tests): deleted with the file.

## Streaming frame comparison (ours vs Streamdown, 4-character steps)

- **Half bold** (`**ve`): both render bold as it arrives. Streamdown uses `<span>`.
- **Half link** (`[the docs](https://e`): ours shows the raw `[the` and then drops it; Streamdown shows the link text as an inert span. **Streamdown is better here.**
- **Open fence** (`` ``` `` / `` ```ts ``, then code): ours shows plain code and holds a lone `` ` `` or `` `` ``. Streamdown flashes the raw backtick (`Here:<br>`` ` ``) on a lone `` ` ``, then shows an empty code block with a copy button at `` ```ts ``. Code appears the same afterwards. Our `PreOrOpen` uses `useIsCodeFenceIncomplete` to keep an open fence unhighlighted, and that works.
- **Table arriving**: ours shows nothing until the delimiter row. Streamdown flashes `| a |` and `| a | b |` as paragraphs, then `| a | b |<br>|--`, then the table. **Worse.**
- **`---` / lone `-`**: ours holds the line; Streamdown shows an **empty bullet list** (`<ul><li></li></ul>`) for one frame, then the `<hr>`. Same for a trailing `-` in a list (an empty extra `li`). **Worse.**
- **Setext**: `Title\n==` appends a zero-width space to the text (copy pollution); final DOM is the same.
- **Raw HTML mid-stream** (`<img src=x onerror…`): Streamdown renders nothing while the tag is partial, ours shows escaped text. Final output is identical.
- All eight cases end with the same final DOM, apart from whitespace nodes and `<span>` for `<strong>`.

## What we would still own

- `remark-mentions`, `imagesAsLinks`, `safeHref` and the `a`, `pre`, `of-mention`, table and bidi components (about 250 lines in `markdown.tsx`).
- The `noSetextHeadings` and `remark-breaks` pair, plus a way to make Streamdown's `marked`-based block splitter agree with it. `parseMarkdownIntoBlocksFn` exists, so we could supply `splitBlocks`. **Unverified;** that would keep our splitter and replace little.
- Overrides for `strong`, `ul`, `ol`, `hr` and table cells, and CSS for the extra wrapper, to keep our `.prose-of` look. **Not done.**
- The held-line logic (tables, lone markers, backticks) if the flashes matter. That is the bulk of `stream-tail.ts`.
- The 4 KB / 250 ms tail throttle.
- `Markdown` (non-streamed) stays on react-markdown unless we also move it. Running two markdown stacks is the worst outcome.

## Risks

- **Version churn:** Streamdown went 1.x → 2.x with a plugin split; defaults (rehype-raw, sanitize, harden) can change between minors. A silent default flip in raw-HTML handling is the risk, because we only stay safe by replacing its plugin list. A test like `zz-xss` (in this PR's description, not committed) should pin that.
- **Size:** the +116 KB gzip session chunk would grow if `@streamdown/code` / `@streamdown/mermaid` / math were added (we avoided them).
- **Maintenance:** Streamdown's behaviours (caret attributes, block wrappers, styled spans, zero-width space) are not ours to fix.
- **Unverified:** real-browser rendering and `pnpm shots` screenshots; CSS impact of the wrapper and default Tailwind classes; `remend`-only adoption; behaviour with `@streamdown/code`; behaviour on very large inputs beyond the 64 KB paragraph test; `isAnimating` caret styling.

## What is in this PR

The experiment code: `block-markdown.tsx` rewritten on Streamdown, the exports added to `markdown.tsx`, `stream-tail.{ts,test.ts}` removed, `streamdown@2.8.1` added. `block-markdown.test.tsx` is left unchanged and so does not compile. That is part of the finding, not a merge candidate.
