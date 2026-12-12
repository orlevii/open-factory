import type { BranchInfo } from "@open-factory/shared";
import { startedByAgent, startedByHuman } from "./copy";

/** "Started by Or · 10 Dec, 14:02" or "Started by @of-cpo"; none when the brief was refused (nobody started it). */
export function startedByLine(
  startedBy: BranchInfo["startedBy"],
  when: string,
): string | undefined {
  if (!startedBy) return undefined;
  return startedBy.kind === "human"
    ? startedByHuman(startedBy.name, when)
    : startedByAgent(startedBy.handle);
}
