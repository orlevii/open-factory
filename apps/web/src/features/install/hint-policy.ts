/**
 * Snooze policy shared by the install and notify hint strips (PWA design §2).
 * One small record per hint in `localStorage`; never required (private windows may refuse it).
 */
export type HintRecord = {
  days: string[];
  snoozedUntil?: number;
  dismissals: number;
  done?: boolean;
};
type HintKey = "bwn-install-hint" | "bwn-notify-hint";

export const HINT_SNOOZE_MS = 14 * 86_400_000;

const fresh = (): HintRecord => ({ days: [], dismissals: 0 });

export function readHint(key: HintKey): HintRecord {
  try {
    const raw: unknown = JSON.parse(localStorage.getItem(key) ?? "null");
    if (typeof raw !== "object" || raw === null) return fresh();
    const r = raw as Record<string, unknown>;
    if (!Array.isArray(r.days) || !r.days.every((d) => typeof d === "string")) return fresh();
    if (typeof r.dismissals !== "number") return fresh();
    const out: HintRecord = { days: r.days.slice(-2), dismissals: r.dismissals };
    if (typeof r.snoozedUntil === "number") out.snoozedUntil = r.snoozedUntil;
    if (r.done === true) out.done = true;
    return out;
  } catch {
    return fresh();
  }
}

export function writeHint(key: HintKey, r: HintRecord): void {
  try {
    localStorage.setItem(key, JSON.stringify(r));
  } catch {}
}

const pad = (n: number) => String(n).padStart(2, "0");

/** Counts the local calendar day once; keeps the two most recent distinct days. */
export function recordDay(r: HintRecord, now: Date): HintRecord {
  const day = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
  if (r.days.includes(day)) return r;
  return { ...r, days: [...r.days, day].slice(-2) };
}

export function hintDue(r: HintRecord, now: number, needDays: 1 | 2): boolean {
  if (r.done) return false;
  if (r.days.length < needDays) return false;
  return r.snoozedUntil === undefined || now >= r.snoozedUntil;
}

/** First "Not now" snoozes for 14 days; the second ends the hint. */
export function notNow(r: HintRecord, now: number): HintRecord {
  const dismissals = r.dismissals + 1;
  if (dismissals >= 2) return { ...r, dismissals, done: true };
  return { ...r, dismissals, snoozedUntil: now + HINT_SNOOZE_MS };
}

/** Installed, or notifications turned on: the hint never returns. */
export function decided(r: HintRecord): HintRecord {
  return { ...r, done: true };
}
