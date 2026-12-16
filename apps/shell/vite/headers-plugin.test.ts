import { describe, expect, test } from "vitest";
import { pagesHeaders } from "./headers-plugin.ts";

/**
 * The headers Cloudflare Pages sends for a path, per its documented `_headers` rules: every matching rule
 * applies in file order, a header set twice is joined with ", ", and `! Name` drops what earlier rules set.
 */
function served(file: string, path: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const block of file.trim().split(/\n\s*\n/)) {
    const [pattern = "", ...lines] = block.split("\n").map((l) => l.trim());
    const [prefix = "", ...rest] = pattern.split("*");
    if (rest.length > 1) throw new Error(`one splat per pattern: ${pattern}`);
    if (
      rest.length === 0
        ? path !== prefix
        : !path.startsWith(prefix) || !path.endsWith(rest[0] ?? "")
    )
      continue;
    for (const line of lines) {
      if (line.startsWith("! ")) {
        delete out[line.slice(2).toLowerCase()];
        continue;
      }
      const at = line.indexOf(":");
      const name = line.slice(0, at).trim().toLowerCase();
      const value = line.slice(at + 1).trim();
      out[name] = out[name] === undefined ? value : `${out[name]}, ${value}`;
    }
  }
  return out;
}

describe("dist/_headers caching", () => {
  const file = pagesHeaders();

  // The page, its fallback for every client route, and the unhashed public files must never be served stale.
  test.each(["/", "/index.html", "/add", "/w/a.example/inbox", "/sw.js", "/manifest.webmanifest"])(
    "%s is never cached",
    (path) => {
      expect(served(file, path)["cache-control"]).toBe("no-store");
    },
  );

  test("hashed assets are immutable, with no no-store joined in", () => {
    expect(served(file, "/assets/index-abc123.js")["cache-control"]).toBe(
      "public, max-age=31536000, immutable",
    );
  });

  test("every path keeps the CSP", () => {
    for (const path of ["/", "/w/a.example/inbox", "/assets/index-abc123.js"])
      expect(served(file, path)["content-security-policy"]).toContain("script-src 'self'");
  });
});
