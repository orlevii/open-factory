import { useEffect, useState } from "react";

/** Whole seconds as m:ss, for an elapsed time and the idle countdown: "0:42", "1:05". */
export function minSec(seconds: number): string {
  const s = Math.max(0, seconds);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

/** A long operation's elapsed time shows from 10 s (DESIGN: Long operations; design 4). */
export const ELAPSED_FROM_MS = 10_000;

/** The spinner beside a wait shows only once it has taken 200 ms, so a quick one never flashes it. */
export const SPINNER_AFTER_MS = 200;

/** The clock, re-read every `every` ms while given (null: read once). */
export function useNow(every: number | null): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (every === null) return;
    setNow(Date.now());
    const id = setInterval(() => setNow(Date.now()), every);
    return () => clearInterval(id);
  }, [every]);
  return now;
}

/** Whether `ms` has passed since the caller mounted: each mount starts its own wait. */
export function useAfter(ms: number): boolean {
  const [done, setDone] = useState(false);
  useEffect(() => {
    const t = setTimeout(() => setDone(true), ms);
    return () => clearTimeout(t);
  }, [ms]);
  return done;
}
