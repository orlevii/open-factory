import { describe, expect, test } from "vitest";
import {
  ancestorsOf,
  apiPath,
  fromSplat,
  joinPath,
  nameOf,
  parentOf,
  segmentsOf,
  toSplat,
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

describe("router splat and API paths", () => {
  test.each(["a b#1%.md", "ü/ä?.txt", ""])("fromSplat(toSplat(%j)) gives the path back", (path) => {
    expect(fromSplat(toSplat(path))).toBe(path);
  });

  test("toSplat encodes each segment once and keeps the slashes", () => {
    expect(toSplat("a b/c#1.md")).toBe("a%20b/c%231.md");
  });

  test("fromSplat of no splat is the root", () => {
    expect(fromSplat(undefined)).toBe("");
  });

  test("fromSplat returns a malformed escape unchanged instead of throwing", () => {
    expect(fromSplat("ok/%zz")).toBe("ok/%zz");
  });

  test("apiPath encodes the whole path for the query string", () => {
    expect(apiPath("a b/c&d.md")).toBe("a%20b%2Fc%26d.md");
  });
});
