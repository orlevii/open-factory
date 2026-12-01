import { describe, expect, test } from "vitest";
import { ancestorsOf, apiPath, joinPath, nameOf, parentOf, segmentsOf } from "./paths";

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
