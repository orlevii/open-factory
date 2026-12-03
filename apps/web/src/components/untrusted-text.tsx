import { Fragment, type ReactNode, useCallback, useLayoutEffect, useRef, useState } from "react";
import { codeTextClass } from "@/components/code-text";

/** Bidi embeddings and isolates, zero-width and direction marks, tag characters, variation selectors, line and paragraph separators, Hangul fillers, soft hyphen, and C0/C1 controls other than tab and newline. */
export function isInvisible(code: number): boolean {
  return (
    (code >= 0x202a && code <= 0x202e) ||
    (code >= 0x2066 && code <= 0x2069) ||
    (code >= 0x200b && code <= 0x200d) ||
    code === 0x2060 ||
    (code >= 0x2061 && code <= 0x2064) ||
    code === 0x200e ||
    code === 0x200f ||
    code === 0x061c ||
    code === 0x00ad ||
    code === 0x180e ||
    (code >= 0x80 && code <= 0x9f) ||
    code === 0xfeff ||
    (code >= 0xe0000 && code <= 0xe007f) ||
    (code >= 0xfe00 && code <= 0xfe0f) ||
    code === 0x2028 ||
    code === 0x2029 ||
    code === 0x115f ||
    code === 0x1160 ||
    code === 0x3164 ||
    code === 0x7f ||
    (code < 0x20 && code !== 0x09 && code !== 0x0a)
  );
}

/** Shows invisible, bidi and control characters as visible tokens, so text can't hide or reorder itself. */
export function visibleControls(s: string): string {
  let out = "";
  // CRLF is a line break, not a control character; a lone CR still shows as a token.
  for (const c of s.replace(/\r\n/g, "\n")) {
    const code = c.codePointAt(0) ?? 0;
    if (!isInvisible(code)) out += c;
    else out += code === 0x1b ? "⟨ESC⟩" : `⟨U+${code.toString(16).toUpperCase().padStart(4, "0")}⟩`;
  }
  return out;
}

/** Third-party code or file text: mono, wrapped anywhere, bidi-isolated, never markdown or links. Past
 *  `clampLines` it shows the last lines, with "Show all · N lines". */
export function UntrustedCode({ text, clampLines = 40 }: { text: string; clampLines?: number }) {
  const [all, setAll] = useState(false);
  const lines = visibleControls(text).split("\n");
  const clamped = !all && lines.length > clampLines;
  const shown = clamped ? lines.slice(-clampLines) : lines;
  return (
    <div>
      <pre
        dir="ltr"
        className={`${codeTextClass} whitespace-pre-wrap [overflow-wrap:anywhere] [unicode-bidi:isolate]`}
      >
        {shown.join("\n")}
      </pre>
      {clamped ? (
        <button
          type="button"
          onClick={() => setAll(true)}
          className="mt-1 text-xs text-muted-foreground underline-offset-2 hover:underline"
        >
          Show all · {lines.length} lines
        </button>
      ) : null}
    </div>
  );
}

/** The text with a `<wbr>` (a break opportunity, never a character) after each `/` `.` `?` `-`, so a long
 *  path or URL wraps at a separator before `overflow-wrap:anywhere` splits a word. Copying is unchanged. */
function withBreaks(text: string) {
  return text.split(/(?<=[/.?-])/).map((part, i) => (
    // biome-ignore lint/suspicious/noArrayIndexKey: a static split of one string, never reordered
    <Fragment key={i}>
      {i > 0 && <wbr />}
      {part}
    </Fragment>
  ));
}

/** A command or URL from a third party: mono, bidi-isolated, control characters shown as tokens, clamped to
 *  two lines with "Show all" when it overflows (a clamp could hide a trailing `; rm …`). `redacted` adds a
 *  muted "(query hidden)" after it. */
export function CommandText({ text, redacted = false }: { text: string; redacted?: boolean }) {
  const [all, setAll] = useState(false);
  const [overflows, setOverflows] = useState(false);
  const ref = useRef<HTMLSpanElement>(null);
  const measure = useCallback(() => {
    const el = ref.current;
    if (el) setOverflows(el.scrollHeight > el.clientHeight);
  }, []);
  // The text changes what fits, and so does the box's width: both re-measure.
  // biome-ignore lint/correctness/useExhaustiveDependencies: `text` is the input the measure depends on
  useLayoutEffect(() => measure(), [measure, text]);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [measure]);
  return (
    <div className="min-w-0">
      <span
        ref={ref}
        dir="ltr"
        className={`font-mono text-[0.8125rem] leading-5 [overflow-wrap:anywhere] [unicode-bidi:isolate] ${all ? "block" : "line-clamp-2"}`}
      >
        {withBreaks(visibleControls(text))}
        {redacted && (
          <>
            {" "}
            <span className="font-sans whitespace-nowrap text-muted-foreground">
              (query hidden)
            </span>
          </>
        )}
      </span>
      {overflows && !all ? (
        <button
          type="button"
          onClick={() => setAll(true)}
          className="mt-1 text-xs text-muted-foreground underline-offset-2 hover:underline pointer-coarse:inline-flex pointer-coarse:min-h-10 pointer-coarse:items-center"
        >
          Show all
        </button>
      ) : null}
    </div>
  );
}

/** Third-party prose (descriptions, commit subjects): Geist, direction from its own text, isolated. */
export function UntrustedProse({ text }: { text: string }) {
  return (
    <span dir="auto" className="[overflow-wrap:anywhere] [unicode-bidi:isolate]">
      {visibleControls(text)}
    </span>
  );
}

/** Human- or agent-written text inside a line (a hand-back note, a cron schedule, a handoff reason): a `<bdi>`,
 *  isolated from the line's direction and wrapping anywhere. Plain text only: pass agent text through
 *  `visibleControls` (or use `UntrustedReason`) so a control character can't hide or reorder it. */
export const Isolated = ({ children }: { children: ReactNode }) => (
  <bdi dir="auto" className="[unicode-bidi:isolate] [overflow-wrap:anywhere]">
    {children}
  </bdi>
);

/** An agent's own words in a line (a handoff reason): plain, isolated, its controls shown as tokens; never
 *  markdown or a link. */
export const UntrustedReason = ({ text }: { text: string }) => (
  <Isolated>{visibleControls(text)}</Isolated>
);
