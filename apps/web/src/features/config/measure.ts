import { useEffect, useState } from "react";

/** How long a folder size may be measured before its line shows a dash (T-11 spec §8.1; T-12's tools folder too). */
export const MEASURE_BUDGET_MS = 1000;

/** Whether `ms` has passed since mount. */
export function useOverBudget(ms: number): boolean {
  const [over, setOver] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setOver(true), ms);
    return () => clearTimeout(timer);
  }, [ms]);
  return over;
}
