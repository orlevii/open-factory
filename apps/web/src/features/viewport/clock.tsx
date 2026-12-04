import { useEffect, useState } from "react";
import { Spinner } from "@/components/ui/spinner";
import { useViewport } from "./viewport-context";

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

/** The spinner before a wait's line, only once it has taken 200 ms (each mount starts its own wait). */
export function DelayedSpinner({ className }: { className?: string }) {
  const slow = useAfter(SPINNER_AFTER_MS);
  return slow ? <Spinner size="text" className={className} /> : null;
}

/** The browser starting, as the strip and the frame both say it: `words` are "Starting the browser…", or
 *  while the image downloads "Downloading the browser (first use)…"; `time` is " · m:ss" (else ""), the
 *  elapsed time, shown while pulling and for a plain start from 10 s (the Long operations rule). Apart, so
 *  a live region can carry the words without the ticking time. `since` is when the start began, on this
 *  window's clock. */
export function useStartingText(since: string | undefined): { words: string; time: string } {
  const { state } = useViewport();
  const now = useNow(1_000);
  const pulling = state.browser.pulling === true;
  const elapsed = since ? Math.max(0, now - Date.parse(since)) : 0;
  return {
    words: pulling ? "Downloading the browser (first use)…" : "Starting the browser…",
    time: pulling || elapsed >= ELAPSED_FROM_MS ? ` · ${minSec(Math.floor(elapsed / 1000))}` : "",
  };
}
