import type { SessionClock } from "../../viewports/sessions.ts";

type Timer = { at: number; ms: number; fn: () => void };

/** A clock that only moves on `advance`, running every timer that falls due on the way (timers set meanwhile too). */
export function fakeClock() {
  let now = 0;
  const timers: Timer[] = [];
  const clock: SessionClock & {
    advance(ms: number): void;
    has(pred: (ms: number) => boolean): boolean;
  } = {
    now: () => now,
    set(fn, ms) {
      const t: Timer = { at: now + ms, ms, fn };
      timers.push(t);
      return () => {
        const i = timers.indexOf(t);
        if (i >= 0) timers.splice(i, 1);
      };
    },
    advance(ms) {
      const end = now + ms;
      for (;;) {
        const due = timers.filter((t) => t.at <= end).sort((a, b) => a.at - b.at)[0];
        if (!due) break;
        timers.splice(timers.indexOf(due), 1);
        now = due.at;
        due.fn();
      }
      now = end;
    },
    has: (pred) => timers.some((t) => pred(t.ms)),
  };
  return clock;
}

export type FakeClock = ReturnType<typeof fakeClock>;
