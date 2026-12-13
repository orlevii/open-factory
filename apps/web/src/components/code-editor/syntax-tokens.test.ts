import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { expect, test } from "vitest";

const css = readFileSync(resolve(import.meta.dirname, "../../styles.css"), "utf8");
const NAMES = [
  "keyword",
  "string",
  "number",
  "comment",
  "property",
  "punctuation",
  "heading",
  "link",
];

/** The body of the first rule whose header matches, brace-balanced. */
function block(header: RegExp): string {
  const m = header.exec(css);
  if (!m) throw new Error(`no block for ${header}`);
  let depth = 0;
  const start = css.indexOf("{", m.index);
  for (let i = start; i < css.length; i++) {
    if (css[i] === "{") depth++;
    else if (css[i] === "}" && --depth === 0) return css.slice(start + 1, i);
  }
  throw new Error("unbalanced");
}

const blocks: Record<string, string> = {
  light: block(/^:root\s*\{/m),
  dark: block(/^:root\[data-theme="dark"\]\s*\{/m),
  "contrast light": block(/@media \(prefers-contrast: more\)\s*\{\s*:root\s*\{/),
  "contrast dark": block(
    /@media \(prefers-contrast: more\)\s*\{\s*:root\[data-theme="dark"\]\s*\{/,
  ),
};

test.each(Object.entries(blocks))(
  "%s block defines all eight syntax tokens as oklch, never in the signal's hues",
  (_n, body) => {
    for (const name of NAMES) {
      const m = new RegExp(`--syntax-${name}:\\s*oklch\\(([\\d.]+) ([\\d.]+) ([\\d.]+)\\);`).exec(
        body,
      );
      if (!m) throw new Error(`--syntax-${name} missing or not oklch`);
      const [l, c, h] = [Number(m[1]), Number(m[2]), Number(m[3])];
      expect(l).toBeGreaterThan(0);
      // Syntax must never read as the signal (Caramel sits at hue 58-66): a coloured token (chroma above
      // 0.05) keeps its hue outside 40-80. Warm neutrals (chroma 0.05 or less) may take any hue; the
      // comment and punctuation tokens are such neutrals on purpose.
      if (c > 0.05) expect(h < 40 || h > 80, `--syntax-${name} hue ${h} at chroma ${c}`).toBe(true);
    }
  },
);
