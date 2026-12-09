import type { ChatEntry } from "@open-factory/shared";
import { formatDay } from "@/features/session/format";
import { startOfLocalDay } from "@/features/viewport/clock";

/**
 * A day divider's label (#352): "Today", "Yesterday", else the day ("2 Dec", "2 Dec 2025" in another year), in the
 * viewer's local time like the speaker lines' times. `today` is the start of the local day (`useLocalDay`).
 */
export function dayLabel(at: number, today: number): string {
  const day = startOfLocalDay(at);
  if (day === today) return "Today";
  const t = new Date(today);
  if (day === new Date(t.getFullYear(), t.getMonth(), t.getDate() - 1).getTime())
    return "Yesterday";
  return formatDay(new Date(at), new Date(today));
}

/**
 * Where the Chat's day dividers go (#352 spec §2.1), by entry index, with their labels. Only a row that starts its own
 * speaker line (a message, a form entry) carries one, dated by its own time: action rows, a fold and the turn's
 * outcome belong to the message above them and take its day, so a turn across midnight never splits. The top of the
 * list always has a label, dated by its first row even when that is an action row or an outcome, Today included, so every row sits under a day and midnight only relabels.
 */
export function dayBreaks(
  entries: readonly ChatEntry[],
  today: number,
): ReadonlyMap<number, string> {
  const out = new Map<number, string>();
  let last: number | undefined;
  entries.forEach((e, i) => {
    // A window that starts mid-turn (action rows, an outcome) still opens under a label, dated by its first row.
    const speaker = e.kind === "message" || e.kind === "form_request";
    if (!speaker && i > 0) return;
    const at = Date.parse(e.kind === "turn_outcome" ? e.endedAt : e.createdAt);
    const day = startOfLocalDay(at);
    if (day !== last) out.set(i, dayLabel(at, today));
    last = day;
  });
  return out;
}
