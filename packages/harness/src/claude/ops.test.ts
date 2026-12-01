import { expect, test } from "vitest";
import { claudeOp } from "./ops.ts";

test.each([
  ["Bash", "shell"],
  ["Read", "read"],
  ["Edit", "edit"],
  ["MultiEdit", "edit"],
  ["Write", "edit"],
  ["NotebookEdit", "edit"],
  ["Grep", "search"],
  ["Glob", "search"],
  ["WebFetch", "web"],
  ["WebSearch", "web"],
  ["TodoWrite", "plan"],
  ["Agent", "subagent"],
  ["mcp__github__create_issue", "mcp"],
  ["Task", "other"],
  ["Monitor", "other"],
  ["BashOutput", "other"],
  ["KillShell", "other"],
  ["Skill", "other"],
  ["CronCreate", "other"],
  ["Mystery", "other"],
  ["toString", "other"],
])("%s -> %s", (name, op) => {
  expect(claudeOp(name)).toBe(op);
});
