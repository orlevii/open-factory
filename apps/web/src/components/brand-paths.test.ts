import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "vitest";
import {
  type Hood,
  LOCKUP,
  LOCKUP_REVERSED,
  LOCKUP_VIEWBOX,
  SMALL,
  SMALL_REVERSED,
  SMALL_VIEWBOX,
  WORDMARK,
} from "./brand-paths";

// __dirname, not import.meta.url: jsdom serves the latter over http.
const BRAND = join(__dirname, "../../../../brand");

function master(file: string) {
  const svg = readFileSync(join(BRAND, file), "utf8");
  return {
    viewBox: svg.match(/viewBox="([^"]+)"/)?.[1],
    paths: [...svg.matchAll(/<path\b[^>]*\sd="([^"]+)"/g)].map((m) => m[1]),
    circles: [...svg.matchAll(/<circle\b[^>]*\scx="([^"]+)"\s+cy="([^"]+)"\s+r="([^"]+)"/g)].map(
      (m) => ({ cx: Number(m[1]), cy: Number(m[2]), r: Number(m[3]) }),
    ),
  };
}

test.each<[Hood, string]>([
  [SMALL, "brownie-symbol-small.svg"],
  [SMALL_REVERSED, "brownie-symbol-small-reversed.svg"],
  [LOCKUP, "brownie-horizontal.svg"],
  [LOCKUP_REVERSED, "brownie-horizontal-reversed.svg"],
])("each logo constant is the master's geometry, unchanged (%#: %s)", (hood, file) => {
  const m = master(file);
  expect(m.circles).toHaveLength(2);
  expect(hood.d).toBe(m.paths[0]);
  expect(hood.eyes).toEqual(m.circles);
});

test("the wordmark is the lockup's second path at its offset", () => {
  for (const file of ["brownie-horizontal.svg", "brownie-horizontal-reversed.svg"]) {
    const m = master(file);
    expect(m.paths).toHaveLength(2);
    expect(WORDMARK.d).toBe(m.paths[1]);
    const offset = readFileSync(join(BRAND, file), "utf8").match(
      /translate\(([\d.]+) 0(?:\.0+)?\)/,
    );
    expect(Number(offset?.[1])).toBe(WORDMARK.x);
  }
});

test("view boxes match the masters", () => {
  expect(SMALL_VIEWBOX).toBe(master("brownie-symbol-small.svg").viewBox);
  expect(SMALL_VIEWBOX).toBe(master("brownie-symbol-small-reversed.svg").viewBox);
  expect(LOCKUP_VIEWBOX).toBe(master("brownie-horizontal.svg").viewBox);
  expect(LOCKUP_VIEWBOX).toBe(master("brownie-horizontal-reversed.svg").viewBox);
});
