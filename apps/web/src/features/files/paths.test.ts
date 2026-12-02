import { describe, expect, test } from "vitest";
import {
  ancestorsOf,
  apiPath,
  joinPath,
  nameOf,
  parentOf,
  resolveRelative,
  segmentsOf,
} from "./paths";

describe("segments and names", () => {
  test.each([
    ["", []],
    ["a", ["a"]],
    ["a/b/c", ["a", "b", "c"]],
  ])("segmentsOf(%j) is %j", (path, expected) => {
    expect(segmentsOf(path)).toEqual(expected);
  });

  test("joinPath joins segments with slashes and is the inverse of segmentsOf", () => {
    expect(joinPath(["a", "b"])).toBe("a/b");
    expect(joinPath([])).toBe("");
    expect(joinPath(segmentsOf("x/y/z"))).toBe("x/y/z");
  });

  test.each([
    ["a/b", "a"],
    ["a", ""],
    ["", ""],
  ])("parentOf(%j) is %j", (path, expected) => {
    expect(parentOf(path)).toBe(expected);
  });

  test.each([
    ["a/b/c.md", "c.md"],
    ["a", "a"],
    ["", ""],
  ])("nameOf(%j) is %j", (path, expected) => {
    expect(nameOf(path)).toBe(expected);
  });

  test("ancestorsOf lists the root and each folder above the path, not the path itself", () => {
    expect(ancestorsOf("a/b/c")).toEqual(["", "a", "a/b"]);
    expect(ancestorsOf("a")).toEqual([""]);
    expect(ancestorsOf("")).toEqual([]);
  });
});

describe("API paths", () => {
  test("apiPath encodes the whole path for the query string", () => {
    expect(apiPath("a b/c&d.md")).toBe("a%20b%2Fc%26d.md");
  });
});

describe("resolveRelative", () => {
  test("goes up out of a folder", () => {
    expect(resolveRelative("references/a.md", "../SKILL.md")).toEqual({ path: "SKILL.md" });
  });
  test("keeps a fragment", () => {
    expect(resolveRelative("SKILL.md", "references/b.md#part")).toEqual({
      path: "references/b.md",
      hash: "part",
    });
  });
  test("a leading ./ resolves in the same folder", () => {
    expect(resolveRelative("a/b.md", "./c.md")).toEqual({ path: "a/c.md" });
  });
  test.each([
    ["a.md", ".", ""],
    ["sub/a.md", "./#x", "sub"],
    ["a/b.md", "c/", "a/c"],
    ["a.md", "a/./b", "a/b"],
    ["a.md", "x/../y", "y"],
  ])("resolveRelative(%j, %j) resolves to %j", (from, href, path) => {
    const r = resolveRelative(from, href);
    expect(r?.path).toBe(path);
  });
  test("decoding happens exactly once: %252e%252e/x is a literal segment, not a parent", () => {
    expect(resolveRelative("a.md", "%252e%252e/x")).toEqual({ path: "%2e%2e/x" });
  });
  test.each([
    ["a.md", "../../x"],
    ["a.md", "../x"],
    ["a/b.md", "../../x"],
    ["a.md", "/etc/x"],
    ["a.md", "https://x"],
    ["a.md", "mailto:a@b.c"],
    ["a.md", "javascript:alert(1)"],
    ["a.md", "%2e%2e/x"],
    ["a.md", "%2E%2E%2Fx"],
    ["a.md", "%2fetc/x"],
    ["a.md", "a\\..\\..\\x"],
    ["a.md", ""],
    ["a.md", "%zz"],
  ])("resolveRelative(%j, %j) is null", (from, href) => {
    expect(resolveRelative(from, href)).toBeNull();
  });
});
