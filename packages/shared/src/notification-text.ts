import { plainPreview } from "./preview.ts";

/** How many characters (graphemes) of someone's words a notification body shows, the ellipsis included. */
export const NOTIFICATION_TEXT_MAX = 120;
/** And at most this many UTF-16 code units, so odd text (a grapheme of hundreds of combining marks) can't push the
 *  Web Push payload past its ~4 KB. A grapheme longer than GRAPHEME_MAX_UNITS keeps only its first code points. */
const TEXT_MAX_UNITS = 480;
const GRAPHEME_MAX_UNITS = 16;

/** A mention token, `<@ref>` or `<@ref|handle>`; the label is only a fallback (the handle shown is always current). */
const MENTION = /<@([0-9A-Za-z][0-9A-Za-z-]*)(?:\|([^<>\n]*))?>/g;
/** A token cut off by a body prefix: `<@ab` at the very end. */
const CUT_MENTION = /<@[^<>\s]*$/;
const FENCE_OPEN = /^[ \t]{0,3}(`{3,}|~{3,})/;
const AUTOLINK = /<((?:https?|mailto):[^<>\s]+)>/g;
const STRIKE = /~~(?=\S)([^~\n]+?)(?<=\S)~~/g;
/** A thematic break (`* * *`, `---`) and a table's separator row: no words in them. */
const RULE_LINE =
  /^[ \t]*(?:(?:[-*_][ \t]*){3,}|\|?[ \t]*:?-+:?[ \t]*(?:\|[ \t]*:?-+:?[ \t]*)+\|?)[ \t]*$/gm;
/** A task list's box, after its list marker. */
const TASK_BOX = /^([ \t]*(?:[-*+]|\d+[.)])[ \t]+)\[[ xX]\][ \t]+/gm;
/** Stands for a code block until the end, so text that says "[code]" is never mistaken for one. */
const CODE = "\uE000";
const CODE_MARK = "[code]";
const ELLIPSIS = "…";
/** How far back from the cut a space may be for the cut to land there instead (a word kept whole). */
const WORD_BACKUP = 15;
const HEADING_LINE = /^[ \t]{0,3}#{1,6}[ \t]+(.*?)(?:[ \t]+#+)?[ \t]*$/;
const LIST_ITEM = /^[ \t]*(?:[-*+]|\d+[.)])[ \t]+\S/;
/** Code blocks in a row (blank lines between them) read as one. */
const CODE_RUN = new RegExp(`${CODE}(?:\\s*${CODE})+`, "g");

const graphemes = new Intl.Segmenter(undefined, { granularity: "grapheme" });

/** Every fenced block as one CODE line. A fence never closed (a body cut short) runs to the end. */
function markCode(markdown: string): string {
  const out: string[] = [];
  let fence: string | undefined;
  for (const line of markdown.split("\n")) {
    if (fence) {
      if (line.trim().startsWith(fence) && line.trim().replace(/^[`~]+/, "") === "")
        fence = undefined;
      continue;
    }
    const open = FENCE_OPEN.exec(line);
    if (open?.[1]) {
      fence = open[1];
      out.push(CODE);
    } else out.push(line);
  }
  return out.join("\n");
}

/**
 * Headings and list items as a sentence: a heading followed by more text ends in ": " unless it already ends in
 * . ! ? or :, and consecutive list items (blank lines between them allowed) are joined by ", " unless the earlier one
 * already ends in punctuation. Markers stay for `plainPreview` to strip.
 */
function sentences(markdown: string): string {
  const lines = markdown.split("\n");
  const out: string[] = [];
  let lastItem = -1;
  lines.forEach((line, i) => {
    const heading = HEADING_LINE.exec(line);
    if (heading) {
      const title = heading[1] ?? "";
      const more = lines.slice(i + 1).some((l) => l.trim() !== "");
      out.push(more && title && !/[.!?:]$/.test(title) ? `${title}:` : title);
      lastItem = -1;
      return;
    }
    if (LIST_ITEM.test(line)) {
      const prev = out[lastItem];
      if (prev !== undefined && !/[.!?,;:]$/.test(prev.trimEnd()))
        out[lastItem] = `${prev.trimEnd()},`;
      lastItem = out.length;
    } else if (line.trim() !== "") lastItem = -1;
    out.push(line);
  });
  return out.join("\n");
}

/** The refs the texts' mentions name, each once, lowercased: what a caller looks up to pass as `handles`. */
export function mentionRefs(texts: readonly string[]): string[] {
  const refs = new Set<string>();
  for (const t of texts) for (const m of t.matchAll(MENTION)) refs.add((m[1] ?? "").toLowerCase());
  return [...refs];
}

/**
 * Someone's words (markdown, maybe a cut prefix) as one short line for a notification body: plain text, a code block
 * as "[code]" (several in a row as one), headings and lists as a sentence, each mention as `@handle` (from `handles` by
 * ref, else the token's label, else `@unknown`) or, for a ref in `labels` (a Chief of Staff the reader can't see), that
 * bare label, a leading mention of `drop` (the person notified) left out, whitespace
 * collapsed, at most `max` graphemes ending in "…" when cut (at a word's end when one is near). Empty when nothing but
 * code (or nothing) is left.
 */
export function notificationText(
  markdown: string,
  o: {
    max?: number;
    handles?: ReadonlyMap<string, string>;
    labels?: ReadonlyMap<string, string>;
    drop?: string;
  } = {},
): string {
  const max = o.max ?? NOTIFICATION_TEXT_MAX;
  let md = markdown.replace(CUT_MENTION, "");
  if (o.drop && /^[0-9a-z-]+$/i.test(o.drop))
    md = md.replace(new RegExp(`^\\s*<@${o.drop}(?:\\|[^<>\\n]*)?>[\\s,:;.!?-]*`, "i"), "");
  const text = plainPreview(
    sentences(markCode(md).replace(RULE_LINE, "").replace(TASK_BOX, "$1"))
      .replace(CODE_RUN, CODE)
      .replace(
        MENTION,
        (_, ref: string, label?: string) =>
          o.labels?.get(ref.toLowerCase()) ??
          `@${o.handles?.get(ref.toLowerCase()) ?? (label || "unknown")}`,
      )
      .replace(AUTOLINK, "$1")
      .replace(STRIKE, "$1"),
  );
  if (text.replaceAll(CODE, "").trim() === "") return "";
  // Each part is one grapheme as shown (the code marker whole, an overlong grapheme cut), with its width.
  const parts = Array.from(graphemes.segment(text), ({ segment: g }) =>
    g === CODE
      ? { text: CODE_MARK, width: CODE_MARK.length }
      : { text: g.length > GRAPHEME_MAX_UNITS ? clip(g) : g, width: 1 },
  );
  const width = parts.reduce((n, p) => n + p.width, 0);
  const units = parts.reduce((n, p) => n + p.text.length, 0);
  if (width <= max && units <= TEXT_MAX_UNITS) return parts.map((p) => p.text).join("");
  const kept: string[] = [];
  let used = 0;
  let size = 0;
  for (const p of parts) {
    if (used + p.width > max - 1 || size + p.text.length > TEXT_MAX_UNITS - 1) break;
    kept.push(p.text);
    used += p.width;
    size += p.text.length;
  }
  const space = kept.findLastIndex((t) => /^\s$/.test(t));
  if (space > 0 && kept.length - space <= WORD_BACKUP) kept.length = space;
  return kept.join("").trimEnd() + ELLIPSIS;
}

/** A grapheme's first code points, at most GRAPHEME_MAX_UNITS code units (never half a surrogate pair). */
function clip(g: string): string {
  let out = "";
  for (const cp of g) {
    if (out.length + cp.length > GRAPHEME_MAX_UNITS) break;
    out += cp;
  }
  return out;
}
