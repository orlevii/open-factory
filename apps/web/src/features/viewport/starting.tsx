import { Spinner } from "@/components/ui/spinner";
import { ELAPSED_FROM_MS, minSec, SPINNER_AFTER_MS, useAfter, useNow } from "./clock";
import { useViewport } from "./viewport-context";

/** The spinner before a wait's line, only once it has taken 200 ms (each mount starts its own wait). */
export function DelayedSpinner({ className }: { className?: string }) {
  const slow = useAfter(SPINNER_AFTER_MS);
  return slow ? <Spinner size="text" className={className} /> : null;
}

/** The browser starting, in words: while the image downloads, the first use's. */
export const startingWords = (pulling: boolean) =>
  pulling ? "Downloading the browser (first use)…" : "Starting the browser…";

/** The browser starting, as the strip says it: `words` are "Starting the browser…", or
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
    words: startingWords(pulling),
    time: pulling || elapsed >= ELAPSED_FROM_MS ? ` · ${minSec(Math.floor(elapsed / 1000))}` : "",
  };
}
