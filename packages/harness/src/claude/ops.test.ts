import { expect, test } from "vitest";
import { bashStdout, claudeArgs, claudeDetail, claudeOp, taskKind, taskOutcome } from "./ops.ts";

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
  expect(claudeArgs("WebFetch", { url: "https://a.b/c", prompt: "Summarize" })).toEqual({
    op: "web",
    url: "https://a.b/c",
    prompt: "Summarize",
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

test("a Write create over 32 KiB keeps its hunk, lines cut, newLines full, partial", () => {
  const content = Array.from({ length: 2000 }, (_, i) => `line ${i} ${"x".repeat(40)}`).join("\n");
  const d = claudeDetail("Write", { file_path: "/a", content }, { type: "create" }, "");
  const file = d?.op === "edit" ? d.files[0] : undefined;
  expect(file?.partial).toBe(true);
  expect(file?.hunks).toHaveLength(1);
  const h = file?.hunks?.[0];
  expect(h?.newLines).toBe(2000);
  expect(h?.lines.length).toBeGreaterThan(0);
  expect(h?.lines.length).toBeLessThan(2000);
  expect(new TextEncoder().encode(JSON.stringify(file?.hunks)).length).toBeLessThanOrEqual(
    32 * 1024,
  );
});

test("stdout/stderr split cuts the capped stderr tail, the head stays in the text", () => {
  const stderr = `HEAD${"e".repeat(20 * 1024)}TAIL`;
  const content = `out\n${stderr}`;
  const r = { stderr };
  const out = bashStdout(content, r);
  const kept = claudeDetail("Bash", { command: "x" }, r, content);
  const tail = kept?.op === "shell" ? (kept.stderr ?? "") : "";
  expect(tail.length).toBe(16 * 1024);
  expect(out.startsWith("out\nHEAD")).toBe(true);
  expect(out + tail).toBe(content);
});

test("stderr that does not end the content is not split off and not in detail", () => {
  const content = "err line\nmore out";
  const r = { stderr: "err line" };
  expect(bashStdout(content, r)).toBe(content);
  const kept = claudeDetail("Bash", { command: "x" }, r, content);
  expect(kept).toEqual({ op: "shell", interrupted: false });
  expect(kept?.op === "shell" && kept.stderr).toBeFalsy();
});

test("stderr at the end of the content is split into detail.stderr", () => {
  const content = "out\nboom";
  const r = { stderr: "boom" };
  expect(bashStdout(content, r)).toBe("out\n");
  expect(claudeDetail("Bash", { command: "x" }, r, content)).toMatchObject({ stderr: "boom" });
});

test("a Read of a very long file keeps only the first lines that fit, marked partial", () => {
  const content = Array.from({ length: 5000 }, (_, i) => `${i + 1}\u2192${"x".repeat(40)}`).join(
    "\n",
  );
  const d = claudeDetail(
    "Read",
    { file_path: "/a" },
    { type: "text", file: { totalLines: 5000 } },
    content,
  );
  if (d?.op !== "read") throw new Error("no read detail");
  expect(d.partial).toBe(true);
  expect(d.lines?.length).toBeGreaterThan(100);
  expect(d.lines?.length).toBeLessThan(5000);
  expect(d.lines?.[0]).toEqual({ n: 1, text: "x".repeat(40) });
  expect(JSON.stringify(d.lines).length).toBeLessThanOrEqual(32 * 1024);
  const short = claudeDetail(
    "Read",
    { file_path: "/a" },
    { type: "text", file: {} },
    "1\u2192a\n2\u2192b",
  );
  expect(short).toEqual({
    op: "read",
    lines: [
      { n: 1, text: "a" },
      { n: 2, text: "b" },
    ],
  });
});

test("a content search over the cap keeps the first lines that fit and the true count", () => {
  const content = Array.from(
    { length: 3000 },
    (_, i) => `src/f${i % 7}.ts:${i + 1}:${"y".repeat(40)}`,
  ).join("\n");
  const d = claudeDetail(
    "Grep",
    { pattern: "y", output_mode: "content" },
    { numFiles: 1 },
    content,
  );
  if (d?.op !== "search" || d.result.kind !== "content") throw new Error("no content result");
  expect(d.result.count).toBe(3000);
  expect(JSON.stringify(d.result.groups).length).toBeLessThanOrEqual(32 * 1024);
  expect(d.result.groups.reduce((n, g) => n + g.lines.length, 0)).toBeLessThan(3000);
});
