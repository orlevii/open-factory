import type { IdentityKey } from "./identity";
import { CONFIG_PAGE_MSG, restartsWhenIdle, restartsWithReports } from "./messages";

/** The identity fields the agent's direct reports see in their own context (their manager's name and handle). */
const SEEN_BY_REPORTS: readonly IdentityKey[] = [
  "displayName",
  "description",
  "reportsTo",
  "handle",
];

/**
 * The footer's outcome line for a dirty Configure draft (spec §13.3a, DA2): what saving will do. Colour alone never
 * restarts, and wins over not running (anything else on an agent that isn't running applies at its next start); the running reports count only when a field they see changed, and only when there
 * are any. `handle` is the saved handle: the rename takes effect at the save.
 */
export function outcomeLine(i: {
  handle: string;
  running: boolean;
  changedIdentity: readonly IdentityKey[];
  filesChanged: boolean;
  runningReports: number;
}): string {
  const colourOnly =
    !i.filesChanged &&
    i.changedIdentity.length > 0 &&
    i.changedIdentity.every((k) => k === "color");
  if (colourOnly) return CONFIG_PAGE_MSG.savesWithoutRestart;
  if (!i.running) return CONFIG_PAGE_MSG.appliesAtNextStart;
  const reportsSee = i.changedIdentity.some((k) => SEEN_BY_REPORTS.includes(k));
  return reportsSee && i.runningReports > 0
    ? restartsWithReports(i.handle, i.runningReports)
    : restartsWhenIdle(i.handle);
}
