import { createContext, use, useCallback, useMemo, useState } from "react";

/**
 * The risk acknowledgement of a runtime change on one page (spec §17.1a): the checkbox, and whether Save has refused
 * it. It belongs to the page, not the row, because the page's Save reads it (and sends `acknowledgedRisk`).
 */
export type RuntimeRisk = {
  checked: boolean;
  /** Save found the box unchecked: the Runtime row's note says so. */
  refused: boolean;
  setChecked(v: boolean): void;
  refuse(): void;
  /** Back to unchecked and unrefused: switching to Docker, Discard, a finished save. */
  reset(): void;
};

export function useRuntimeRiskState(): RuntimeRisk {
  const [state, setState] = useState({ checked: false, refused: false });
  const setChecked = useCallback((v: boolean) => setState({ checked: v, refused: false }), []);
  const refuse = useCallback(() => setState((s) => ({ ...s, refused: true })), []);
  const reset = useCallback(() => setState({ checked: false, refused: false }), []);
  return useMemo(
    () => ({ ...state, setChecked, refuse, reset }),
    [state, setChecked, refuse, reset],
  );
}

export const RuntimeRiskContext = createContext<RuntimeRisk | null>(null);
export const useRuntimeRiskContext = () => use(RuntimeRiskContext);

/**
 * Whether a save must carry the acknowledgement: a harness with a `localRisk`, the runtime going to Local from
 * something that wasn't Local. An agent already saved as Local, and every unrelated save, never asks again.
 */
export const runtimeNeedsAck = (
  localRisk: string | undefined,
  saved: unknown,
  pending: unknown,
): boolean => Boolean(localRisk) && pending === "local" && saved !== "local";
