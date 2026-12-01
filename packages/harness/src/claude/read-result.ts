// `     1→text` (current CLI) or `1\ttext` (older): the file's line number, then the line.
const NUMBERED = /^\s*(\d+)(?:→|\t)(.*)$/;

/** A Read result's lines with the `N→` prefixes taken off into numbers. A `<system-reminder>` block
 *  the CLI appends is dropped; any other unnumbered line is kept without a number. */
export function parseNumbered(content: string): { n: number | null; text: string }[] {
  const out: { n: number | null; text: string }[] = [];
  let reminder = false;
  for (const raw of content.replace(/\r\n/g, "\n").split("\n")) {
    const m = NUMBERED.exec(raw);
    if (m && !reminder) {
      out.push({ n: Number(m[1]), text: m[2] ?? "" });
      continue;
    }
    const t = raw.trim();
    if (t.startsWith("<system-reminder>")) reminder = true;
    if (reminder) {
      if (t.endsWith("</system-reminder>")) reminder = false;
      continue;
    }
    out.push({ n: null, text: raw });
  }
  while (out.length > 0 && out.at(-1)?.n === null && !out.at(-1)?.text.trim()) out.pop();
  return out;
}
