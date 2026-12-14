import { describe, expect, test } from "vitest";
import { buildPatterns, type Pattern } from "./patterns.ts";

const V = "synthetic-gh-0123456789";

function strings(patterns: Pattern[]): string[] {
  return patterns.map((p) => p.bytes.toString("utf8"));
}

function labelOf(patterns: Pattern[], s: string): string | undefined {
  return patterns.find((p) => p.bytes.equals(Buffer.from(s)))?.label.toString("utf8");
}

test("raw value", () => {
  const { patterns, unmasked } = buildPatterns([{ name: "GH_TOKEN", value: V }]);
  expect(strings(patterns)).toContain(V);
  expect(labelOf(patterns, V)).toBe("••••GH_TOKEN");
  expect(unmasked).toEqual([]);
});

test("raw value is the UTF-8 bytes", () => {
  const v = "synthétique-ключ";
  const { patterns } = buildPatterns([{ name: "K", value: v }]);
  expect(patterns.some((p) => p.bytes.equals(Buffer.from(v, "utf8")))).toBe(true);
});

test("base64 standard and url-safe, unpadded", () => {
  const { patterns } = buildPatterns([{ name: "GH_TOKEN", value: V }]);
  const std = Buffer.from(V).toString("base64").replace(/=+$/, "");
  const url = Buffer.from(V).toString("base64url");
  expect(strings(patterns)).toContain(std);
  expect(strings(patterns)).toContain(url);
  expect(labelOf(patterns, std)).toBe("••••GH_TOKEN");
});

describe("the embedded base64 cores at offsets 1 and 2", () => {
  test("base64('user:' + v) contains one of the cores (Basic auth), for prefixes of lengths 0-5", () => {
    const { patterns } = buildPatterns([{ name: "GH_TOKEN", value: V }]);
    for (const user of ["", "u", "us", "use", "user", "user:"]) {
      const enc = Buffer.from(`${user}${V}`).toString("base64");
      expect(
        patterns.some((p) => enc.includes(p.bytes.toString("latin1"))),
        `prefix ${JSON.stringify(user)}`,
      ).toBe(true);
    }
  });

  test("any prefix and suffix, any value length, both alphabets, binary-ish values", () => {
    for (let n = 6; n <= 40; n++) {
      // "?>?" and ">>>" encode to "Pz4/" and "Pj4+": the encodings hit '+' and '/'.
      const value = "?>?>>>~aÿ".repeat(10).slice(0, n);
      const valueBytes = Buffer.from(value);
      const { patterns } = buildPatterns([{ name: "X", value }]);
      for (let pre = 0; pre <= 11; pre++) {
        for (let post = 0; post <= 3; post++) {
          const payload = Buffer.concat([
            Buffer.alloc(pre, 0xfb),
            valueBytes,
            Buffer.alloc(post, 0xff),
          ]);
          for (const enc of [payload.toString("base64"), payload.toString("base64url")]) {
            expect(
              patterns.some((p) => enc.includes(p.bytes.toString("latin1"))),
              `n=${n} pre=${pre} post=${post} enc=${enc}`,
            ).toBe(true);
          }
        }
      }
    }
  });

  test("each core is exactly the value-only characters of its alignment", () => {
    const { patterns } = buildPatterns([{ name: "GH_TOKEN", value: V }]);
    const s = strings(patterns);
    // k=1: 8 bits of prefix -> first 2 chars depend on prefix; value ends at bit 8*24=192 -> 32 chars.
    const e1 = Buffer.concat([Buffer.alloc(1), Buffer.from(V)]).toString("base64");
    expect(s).toContain(e1.slice(2, 32));
    // k=2: 16 bits of prefix -> 3 chars; value ends at bit 8*25=200 -> floor(200/6)=33.
    const e2 = Buffer.concat([Buffer.alloc(2), Buffer.from(V)]).toString("base64");
    expect(s).toContain(e2.slice(3, 33));
  });
});

test("url-safe twins of every core", () => {
  const value = "ÿû?>synthetic~~??>>ÿ";
  const { patterns } = buildPatterns([{ name: "X", value }]);
  const s = strings(patterns);
  for (const p of s) {
    if (/^[A-Za-z0-9+/]+$/.test(p) && /[+/]/.test(p)) {
      expect(s, `twin of ${p}`).toContain(p.replace(/\+/g, "-").replace(/\//g, "_"));
    }
  }
  expect(s.some((p) => /[+/]/.test(p) && /^[A-Za-z0-9+/]+$/.test(p))).toBe(true);
});

test("URL encoded, lower-case hex and form variants only when they differ", () => {
  const value = "syn/th+etic val";
  const { patterns } = buildPatterns([{ name: "X", value }]);
  const s = strings(patterns);
  expect(s).toContain("syn%2Fth%2Betic%20val");
  expect(s).toContain("syn%2fth%2betic%20val");
  expect(s).toContain("syn%2Fth%2Betic+val");
  expect(s).toContain("syn%2fth%2betic+val");

  // A value URL encoding leaves alone yields no extra patterns.
  const plain = buildPatterns([{ name: "P", value: "synthetic-plain" }]);
  const ps = strings(plain.patterns);
  expect(ps.filter((p) => p === "synthetic-plain")).toHaveLength(1);
  expect(ps.some((p) => p.includes("%"))).toBe(false);
});

test("values under 6 bytes are unmasked and produce no pattern", () => {
  const { patterns, unmasked } = buildPatterns([
    { name: "SHORT", value: "abcde" },
    { name: "EMPTY", value: "" },
    { name: "LONG", value: "abcdef" },
    // 3 characters but 6 bytes in UTF-8: masked.
    { name: "WIDE", value: "ééé" },
  ]);
  expect(unmasked).toEqual(["SHORT", "EMPTY"]);
  const labels = patterns.map((p) => p.label.toString("utf8"));
  expect(labels.some((l) => l.endsWith("SHORT") || l.endsWith("EMPTY"))).toBe(false);
  expect(labels).toContain("••••LONG");
  expect(labels).toContain("••••WIDE");
});

test("two names with the same value keep the first name", () => {
  const { patterns } = buildPatterns([
    { name: "FIRST", value: V },
    { name: "SECOND", value: V },
  ]);
  const keys = patterns.map((p) => p.bytes.toString("hex"));
  expect(new Set(keys).size).toBe(keys.length);
  for (const p of patterns) expect(p.label.toString("utf8")).toBe("••••FIRST");
});

test("a value that is a substring of another stays a separate pattern", () => {
  const { patterns } = buildPatterns([
    { name: "LONGER", value: `${V}-extra` },
    { name: "INNER", value: V },
  ]);
  expect(labelOf(patterns, V)).toBe("••••INNER");
  expect(labelOf(patterns, `${V}-extra`)).toBe("••••LONGER");
});

test("a core shorter than 6 characters is dropped", () => {
  // The smallest masked value is 6 bytes, whose cores are 8 (k=0), 7 (k=1) and 7 (k=2)
  // characters, so through this API every pattern is at least 6 bytes and the 7-char cores stay.
  const { patterns } = buildPatterns([{ name: "X", value: "abcdef" }]);
  for (const p of patterns) expect(p.bytes.length).toBeGreaterThanOrEqual(6);
  const e1 = Buffer.from("\0abcdef").toString("base64").slice(2, 9);
  const e2 = Buffer.from("\0\0abcdef").toString("base64").slice(3, 10);
  expect(strings(patterns)).toContain(e1);
  expect(strings(patterns)).toContain(e2);
});

test("patterns are deduplicated by bytes and sorted longest first", () => {
  const { patterns } = buildPatterns([
    { name: "A", value: "synthetic-a" },
    { name: "B", value: "syn/th etic-b-longer-value" },
  ]);
  const keys = patterns.map((p) => p.bytes.toString("hex"));
  expect(new Set(keys).size).toBe(keys.length);
  const lengths = patterns.map((p) => p.bytes.length);
  expect(lengths).toEqual([...lengths].sort((a, b) => b - a));
  expect(patterns.length).toBeGreaterThan(5);
});
