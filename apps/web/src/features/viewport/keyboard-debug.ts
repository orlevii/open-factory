/**
 * TEMPORARY (browser plan Task 5.6): `?debug=keyboard` measures the phone keyboard on a real device: the
 * iPhone hit-test's round trip (touchstart's `hit` to its answer, `performance.now()`), how often a tap
 * ended before the answer (the focus fallback), and on Android how often `focus{editable}` came after the
 * tap's activation window closed. Only times and counts are logged, never a point, a field or any page
 * content. Off unless the URL asks for it. Delete this file once spec §19 has the device results.
 */

type Stats = { rtts: number[]; taps: number; fallbacks: number; late: number; shows: number };

let stats: Stats | null = null;
let asked: number | null = null;

function on(): Stats | null {
  if (stats) return stats;
  if (typeof location === "undefined") return null;
  if (new URLSearchParams(location.search).get("debug") !== "keyboard") return null;
  stats = { rtts: [], taps: 0, fallbacks: 0, late: 0, shows: 0 };
  return stats;
}

const pct = (sorted: number[], p: number) =>
  sorted[Math.min(sorted.length - 1, Math.floor((sorted.length - 1) * p))] ?? 0;

function report(s: Stats) {
  const sorted = [...s.rtts].sort((a, b) => a - b);
  console.info(
    `[keyboard] hit median ${Math.round(pct(sorted, 0.5))}ms p90 ${Math.round(pct(sorted, 0.9))}ms (n=${sorted.length}) · fallback ${s.fallbacks}/${s.taps} taps · android late ${s.late}/${s.shows}`,
  );
}

export const keyboardDebug = {
  /** touchstart sent a `hit`. */
  asked() {
    if (on()) asked = performance.now();
  },
  /** Its answer arrived. */
  answered() {
    const s = on();
    if (!s || asked === null) return;
    s.rtts.push(performance.now() - asked);
    asked = null;
  },
  /** A tap ended: `fallback` when no answer had arrived yet. */
  tap(fallback: boolean) {
    const s = on();
    if (!s) return;
    s.taps++;
    if (fallback) s.fallbacks++;
    report(s);
  },
  /** Android asked to show the keyboard for a `focus{editable}`; `late` when the activation had expired. */
  show(late: boolean) {
    const s = on();
    if (!s) return;
    s.shows++;
    if (late) s.late++;
    report(s);
  },
};
