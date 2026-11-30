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
  const keyframesStart = css.indexOf("@keyframes of-tooth-breathe");
  expect(keyframesStart).toBeGreaterThanOrEqual(0);
  const keyframes = blockAt(css, css.indexOf("{", keyframesStart));
  const props = [...keyframes.matchAll(/([a-z-]+)\s*:/g)].map((m) => m[1]);
  expect(props).toEqual(["opacity"]);

  // The animation declaration exists once, and only inside the no-preference query.
  const query = "@media (prefers-reduced-motion: no-preference)";
  const queryStart = css.indexOf(query);
  expect(queryStart).toBeGreaterThanOrEqual(0);
  const queryBody = blockAt(css, css.indexOf("{", queryStart));
  const queryEnd = css.indexOf("{", queryStart) + queryBody.length + 1;

  const decls = [...css.matchAll(/animation:\s*of-tooth-breathe\b/g)].map((m) => m.index ?? -1);
  expect(decls.length).toBe(1);
  expect(decls[0]).toBeGreaterThan(queryStart);
  expect(decls[0]).toBeLessThan(queryEnd);
  expect(queryBody).toMatch(
    /\.of-tooth\s*\{\s*animation:\s*of-tooth-breathe\s+2s\s+var\(--ease-in-out\)\s+infinite;?\s*\}/,
  );
});

test("data-instant doesn't stop the tooth", () => {
  // The rule that kills animations under data-instant: its selector must exempt the tooth.
  const killRules = [...css.matchAll(/([^{}]+)\{[^{}]*?animation:\s*none !important;/g)].map((m) =>
    (m[1] ?? "").replace(/\/\*[\s\S]*?\*\//g, "").trim(),
  );
  const killRule = killRules.find((s) => s.includes("[data-instant]"));
  expect(killRule).toBeDefined();
  expect(killRule).toContain(":root[data-instant] *:not(.of-tooth)");
});
