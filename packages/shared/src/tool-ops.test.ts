import { describe, expect, test } from "vitest";
import { OPS, searchResultSchema, toolArgsSchema, toolDetailSchema } from "./tool-ops.ts";

describe("tool operations", () => {
  test("the ops are the nine the factory shows", () => {
    expect(OPS).toEqual([
      "shell",
      "read",
      "edit",
      "search",
      "web",
      "subagent",
      "mcp",
      "plan",
      "other",
    ]);
  });

  test.each([
    { op: "shell", command: "ls", background: true },
    { op: "read", path: "/a", offset: 1, limit: 10 },
    { op: "edit", files: [{ path: "/a", change: "move", movePath: "/b" }] },
    { op: "search", mode: "content", pattern: "x" },
    { op: "web", url: "https://example.com" },
    { op: "subagent", prompt: "look", subagentType: "Explore" },
    { op: "mcp", server: "s", tool: "t", arguments: { a: 1 } },
    { op: "plan", steps: [{ text: "a", status: "in_progress" }] },
    { op: "other" },
  ])("args for %o parse unchanged", (args) => {
    expect(toolArgsSchema.parse(args)).toEqual(args);
  });

  test.each([
    { kind: "files", count: 1 },
    { kind: "content", count: 1, groups: [{ file: "a.ts", lines: [{ text: "x" }] }] },
    { kind: "nope", count: 1, files: [] },
  ])("a search result %o without its kind's fields is refused", (result) => {
    expect(toolDetailSchema.safeParse({ op: "search", result }).success).toBe(false);
  });

  test("a counts search result keeps the per-file count", () => {
    const result = {
      kind: "counts",
      count: 3,
      fileCount: 1,
      files: [{ file: "a.ts", n: 3 }],
    };
    expect(searchResultSchema.parse(result)).toEqual(result);
  });
});
