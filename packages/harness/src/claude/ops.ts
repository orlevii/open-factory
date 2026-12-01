import type { Op } from "@open-factory/shared";

const BY_NAME: Record<string, Op> = {
  Bash: "shell",
  Read: "read",
  Edit: "edit",
  MultiEdit: "edit",
  Write: "edit",
  NotebookEdit: "edit",
  Grep: "search",
  Glob: "search",
  WebFetch: "web",
  WebSearch: "web",
  TodoWrite: "plan",
  Agent: "subagent",
};

/** A Claude Code tool name to its neutral operation; unknown tools are `other`. */
export function claudeOp(name: string): Op {
  if (/^mcp__[^_].*?__.+/.test(name)) return "mcp";
  return Object.hasOwn(BY_NAME, name) ? (BY_NAME[name] as Op) : "other";
}
