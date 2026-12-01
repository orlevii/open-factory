import { CODEX_PERMISSIONS_COPY as COPY } from "./messages";

/**
 * A forbidden command as the one line the user reads and types. A token shows bare unless it is empty or holds
 * whitespace, a quote or a backslash, when it shows as a JSON string; a line parses back by shell-like words: runs of
 * whitespace separate, "double quotes" take JSON escapes, 'single quotes' are literal. An entry therefore survives
 * being shown and saved again unchanged.
 */
const NEEDS_QUOTES = /^$|[\s"'\\]/;

export const toLine = (argv: readonly string[]): string =>
  argv.map((t) => (NEEDS_QUOTES.test(t) ? JSON.stringify(t) : t)).join(" ");

/** The entry's tokens, or the error for a quote that never closes. */
export function toArgv(line: string): string[] | { error: string } {
  const out: string[] = [];
  let i = 0;
  while (i < line.length) {
    if (/\s/.test(line[i] as string)) {
      i++;
      continue;
    }
    let token = "";
    // One word: bare runs and quoted runs, touching, make a single token.
    while (i < line.length && !/\s/.test(line[i] as string)) {
      const c = line[i] as string;
      if (c === '"') {
        let j = i + 1;
        while (j < line.length && line[j] !== '"') j += line[j] === "\\" ? 2 : 1;
        if (j >= line.length) return { error: COPY.unclosedQuote };
        try {
          token += JSON.parse(line.slice(i, j + 1)) as string;
        } catch {
          return { error: COPY.badQuote };
        }
        i = j + 1;
      } else if (c === "'") {
        const j = line.indexOf("'", i + 1);
        if (j < 0) return { error: COPY.unclosedQuote };
        token += line.slice(i + 1, j);
        i = j + 1;
      } else {
        token += c;
        i++;
      }
    }
    out.push(token);
  }
  return out;
}
