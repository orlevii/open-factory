import { expect, test } from "vitest";
import { claudeArgs, claudeOp, taskKind, taskOutcome } from "./ops.ts";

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

test("claudeArgs reads the neutral fields of each op", () => {
  expect(claudeArgs("Write", { file_path: "/a", content: "x" })).toEqual({
    op: "edit",
    files: [{ path: "/a", change: "create" }],
  });
  expect(claudeArgs("NotebookEdit", { notebook_path: "/n.ipynb" })).toEqual({
    op: "edit",
    files: [{ path: "/n.ipynb", change: "update" }],
  });
  expect(claudeArgs("Grep", { pattern: "x", output_mode: "count" })).toEqual({
    op: "search",
    pattern: "x",
    mode: "count",
  });
  expect(claudeArgs("Glob", { pattern: "*.ts" })).toMatchObject({ op: "search", mode: "files" });
  expect(claudeArgs("mcp__factory__send_message", { a: 1 })).toEqual({
    op: "mcp",
    server: "factory",
    tool: "send_message",
    arguments: { a: 1 },
  });
  expect(claudeArgs("TodoWrite", { todos: [{ content: "a", status: "in_progress" }] })).toEqual({
    op: "plan",
    steps: [{ text: "a", status: "in_progress" }],
  });
  expect(claudeArgs("Bash", { command: "ls", run_in_background: true })).toEqual({
    op: "shell",
    command: "ls",
    background: true,
  });
});

test("taskKind and taskOutcome", () => {
  expect(taskKind("local_bash", "Monitor")).toBe("monitor");
  expect(taskKind("local_bash", "Bash")).toBe("shell");
  expect(taskKind("local_agent", undefined)).toBe("agent");
  expect(taskKind("x", undefined)).toBe("other");
  expect(taskOutcome("killed")).toBe("stopped");
  expect(taskOutcome("failed")).toBe("failed");
  expect(taskOutcome("whatever")).toBe("completed");
});
