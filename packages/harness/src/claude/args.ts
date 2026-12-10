import type { AgentRuntimeSpec } from "../types.ts";

export function buildClaudeArgs(
  spec: AgentRuntimeSpec,
  /** `fork` (with `resumeSessionId`, the snapshot's id) starts a new session from that one (spec §7.5). */
  opts: { resumeSessionId?: string; fork?: true },
): string[] {
  const args = [
    "-p",
    "--input-format",
    "stream-json",
    "--output-format",
    "stream-json",
    "--verbose",
    // U3 §11.1: token streaming; the persisted lines are unchanged by it.
    "--include-partial-messages",
  ];
  if (spec.harness.permissionMode === "bypass") args.push("--dangerously-skip-permissions");
  else args.push("--permission-mode", "auto");
  if (opts.resumeSessionId) {
    args.push("--resume", opts.resumeSessionId);
    if (opts.fork) args.push("--fork-session");
  }
  if (spec.model) args.push("--model", spec.model);
  if (spec.effort) args.push("--effort", spec.effort);
  return args;
}
