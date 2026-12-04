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

/** The refs the texts' mentions name, each once, lowercased: what a caller looks up to pass as `handles`. */
export function mentionRefs(texts: readonly string[]): string[] {
  const refs = new Set<string>();
  for (const t of texts) for (const m of t.matchAll(MENTION)) refs.add((m[1] ?? "").toLowerCase());
  return [...refs];
}

/**
 * Someone's words (markdown, maybe a cut prefix) as one short line for a notification body: plain text, a code block
 * as "[code]", each mention as `@handle` (from `handles` by ref, else the token's label, else `@unknown`), whitespace
 * collapsed, at most `max` graphemes ending in "…" when cut. Empty when nothing but code (or nothing) is left.
 */
export function notificationText(
  markdown: string,
  o: { max?: number; handles?: ReadonlyMap<string, string> } = {},
): string {
  const max = o.max ?? NOTIFICATION_TEXT_MAX;
  const text = plainPreview(
    markCode(markdown.replace(CUT_MENTION, ""))
      .replace(RULE_LINE, "")
      .replace(TASK_BOX, "$1")
      .replace(
        MENTION,
        (_, ref: string, label?: string) =>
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
  let out = "";
  let used = 0;
  for (const p of parts) {
    if (used + p.width > max - 1 || out.length + p.text.length > TEXT_MAX_UNITS - 1) break;
    out += p.text;
    used += p.width;
  }
  return out.trimEnd() + ELLIPSIS;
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
