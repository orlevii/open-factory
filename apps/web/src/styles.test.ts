import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "vitest";
import { SRC } from "./test/ui-contract-files";

const css = readFileSync(join(SRC, "styles.css"), "utf8");

// The text between the "{" at `open` and its matching "}".
function blockAt(text: string, open: number): string {
  let depth = 0;
  for (let i = open; i < text.length; i++) {
    if (text[i] === "{") depth++;
    if (text[i] === "}") {
      depth--;
      if (depth === 0) return text.slice(open + 1, i);
    }
  }
  throw new Error("unbalanced braces");
}

test("the tooth breathes only under no-preference", () => {
  // Keyframes animate opacity and nothing else.
  const keyframesStart = css.indexOf("@keyframes bwn-tooth-breathe");
  expect(keyframesStart).toBeGreaterThanOrEqual(0);
  const keyframes = blockAt(css, css.indexOf("{", keyframesStart));
  const props = [...keyframes.matchAll(/([a-z-]+)\s*:/g)].map((m) => m[1]);
  expect(props).toEqual(["opacity"]);
  // 1 → 0.7 → 1: the trough is the 50% stop, 0.7, and it is the only stop (the ends are the base opacity).
  expect([...keyframes.matchAll(/(\d+%)\s*\{/g)].map((m) => m[1])).toEqual(["50%"]);
  expect(keyframes).toMatch(/50%\s*\{\s*opacity:\s*0\.7;?\s*\}/);

  // The animation declaration exists once, and only inside the no-preference query.
  const query = "@media (prefers-reduced-motion: no-preference)";
  const queryStart = css.indexOf(query);
  expect(queryStart).toBeGreaterThanOrEqual(0);
  const queryBody = blockAt(css, css.indexOf("{", queryStart));
  const queryEnd = css.indexOf("{", queryStart) + queryBody.length + 1;

  const decls = [...css.matchAll(/animation:\s*bwn-tooth-breathe\b/g)].map((m) => m.index ?? -1);
  expect(decls.length).toBe(1);
  expect(decls[0]).toBeGreaterThan(queryStart);
  expect(decls[0]).toBeLessThan(queryEnd);
  expect(queryBody).toMatch(
    /\.bwn-tooth\s*\{\s*animation:\s*bwn-tooth-breathe\s+2s\s+var\(--ease-in-out\)\s+infinite;?\s*\}/,
  );
});

test("data-instant doesn't stop the tooth", () => {
  // The rule that kills animations under data-instant: its selector must exempt the tooth.
  const killRules = [...css.matchAll(/([^{}]+)\{[^{}]*?animation:\s*none !important;/g)].map((m) =>
    (m[1] ?? "").replace(/\/\*[\s\S]*?\*\//g, "").trim(),
  );
  const killRule = killRules.find((s) => s.includes("[data-instant]"));
  expect(killRule).toBeDefined();
  expect(killRule).toContain(":root[data-instant] *:not(.bwn-tooth)");
});

test("the selected sidebar row: scoped fill, a muted text token that holds 4.5:1, ink focus ring, derived press", () => {
  // Light, dark, and both prefers-contrast blocks define the muted-on-selected token.
  expect(css).toContain("--sidebar-selected: oklch(0.865 0.008 250);");
  expect(css).toContain("--sidebar-selected: oklch(0.33 0.009 255);");
  expect(
    [...css.matchAll(/--sidebar-muted-selected:\s*oklch\(([^)]*)\)/g)].map((m) => m[1]),
  ).toEqual(["0.44 0.01 255", "0.72 0.008 250", "0.36 0.01 255", "0.86 0.005 250"]);
  expect(css).toContain("--color-sidebar-muted-selected: var(--sidebar-muted-selected);");
  // The ring on a selected row is the sidebar ink; the press derives from the selected fill.
  expect(css).toMatch(
    /\[data-sidebar="sidebar"\] \[data-active\]:focus-visible\s*\{\s*outline-color:\s*var\(--sidebar-foreground\);/,
  );
  expect(css).toMatch(
    /\[data-agent-row\]\[data-active\]\[data-pressed\]\s*\{\s*background:\s*color-mix\(in oklch, var\(--sidebar-selected\), var\(--foreground\) 6%\);/,
  );
});
