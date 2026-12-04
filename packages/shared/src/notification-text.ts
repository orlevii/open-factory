import { plainPreview } from "./preview.ts";

/** How many characters (graphemes) of someone's words a notification body shows, the ellipsis included. */
export const NOTIFICATION_TEXT_MAX = 120;

/** A mention token, `<@ref>` or `<@ref|handle>`; the label is only a fallback (the handle shown is always current). */
const MENTION = /<@([0-9A-Za-z][0-9A-Za-z-]*)(?:\|([^<>\n]*))?>/g;
/** A token cut off by a body prefix: `<@ab` at the very end. */
const CUT_MENTION = /<@[^<>\s]*$/;
const FENCE_OPEN = /^[ \t]{0,3}(`{3,}|~{3,})/;
const AUTOLINK = /<((?:https?|mailto):[^<>\s]+)>/g;
const STRIKE = /~~(?=\S)([^~\n]+?)(?<=\S)~~/g;
/** Stands for a code block until the end, so text that says "[code]" is never mistaken for one. */
const CODE = "";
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
      .replace(
        MENTION,
        (_, ref: string, label?: string) =>
          `@${o.handles?.get(ref.toLowerCase()) ?? (label || "unknown")}`,
      )
      .replace(AUTOLINK, "$1")
      .replace(STRIKE, "$1"),
  );
  if (text.replaceAll(CODE, "").trim() === "") return "";
  const parts = Array.from(graphemes.segment(text.replaceAll(CODE, CODE_MARK)), (s) => s.segment);
  if (parts.length <= max) return parts.join("");
  return (
    parts
      .slice(0, max - 1)
      .join("")
      .trimEnd() + ELLIPSIS
  );
}
