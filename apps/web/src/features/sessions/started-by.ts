import type { SessionInfo } from "@brownie/shared";
import { SESSION_DETAILS, shortDay, startedByAgent, startedByHuman, startedFrom } from "./copy";

/**
 * "Started by Or · 10 Dec, 14:02" or "Started by @of-cpo"; none when the brief was refused (nobody started it). With
 * `from` (the first message's meta), "· From main" or "· Empty" follows.
 */
export function startedByLine(
  startedBy: SessionInfo["startedBy"],
  when: string,
  from?: SessionInfo["startedFrom"],
): string | undefined {
  if (!startedBy) return undefined;
  const line =
    startedBy.kind === "human"
      ? startedByHuman(startedBy.name, when)
      : startedByAgent(startedBy.handle);
  return from ? `${line} · ${startedFrom[from]}` : line;
}

/** An ex-main's line in place of "Started by …": "Was @of-cpo's main until 14 Dec." */
export const wasMainLine = (parentHandle: string, until: string): string =>
  SESSION_DETAILS.wasMainUntil(parentHandle, shortDay(until));
