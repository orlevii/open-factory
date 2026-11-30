import { describe, expect, test } from "vitest";
import { ApiError } from "../errors.js";
import { parseWalkedPath, resolveWalked } from "./walked-path.js";

describe("parseWalkedPath", () => {
  test.each(["/etc", "a/../b", "..", "./a", "a//b", "a/", "a\0b"])(
    "%j is refused as invalid_path",
    (raw) => {
      let caught: unknown;
      try {
        parseWalkedPath(raw);
      } catch (err) {
        caught = err;
      }
      expect(caught).toBeInstanceOf(ApiError);
      expect(caught).toMatchObject({ status: 400, code: "invalid_path" });
    },
  );

  test.each([
    ["", []],
    ["projects/open-factory/a b#1%.md", ["projects", "open-factory", "a b#1%.md"]],
    [".claude-config", [".claude-config"]],
  ])("%j parses to its segments", (raw, segments) => {
    expect(parseWalkedPath(raw)).toEqual(segments);
  });
});

describe("resolveWalked", () => {
  test("joins the workdir with the segments", () => {
    expect(resolveWalked("/work", ["projects", "a b.md"])).toBe("/work/projects/a b.md");
  });

  test("the root resolves to the workdir itself", () => {
    expect(resolveWalked("/work", [])).toBe("/work");
  });
});
