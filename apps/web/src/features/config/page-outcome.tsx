import type { CapabilityView } from "@open-factory/shared";
import { useCallback, useMemo, useState } from "react";
import type { Outcome } from "@/components/forms/form-outcome";
import { Button } from "@/components/ui/button";
import { kitNames, kitReorderChanges, reorderSentence } from "./kit-order";
import { CONFIG_PAGE_COPY } from "./messages";
import { readYamlRecord } from "./yaml-record";

/** The outcome line of a page with one save (DESIGN.md → Page forms), shared by the agent page and the profile tab. */
export type PageOutcome =
  | { kind: "none" }
  | { kind: "saved" | "discarded"; text: string }
  | { kind: "error"; text: string };

export const NO_PAGE_OUTCOME: PageOutcome = { kind: "none" };

/** The next edit ends a "Saved." or a "Discarded."; an error stays until acted on. */
export const clearTransient = (o: PageOutcome): PageOutcome =>
  o.kind === "saved" || o.kind === "discarded" ? NO_PAGE_OUTCOME : o;

/** One state for the outcome and its key, so the key never lags its message. `setOutcome` is stable. */
export function usePageOutcome() {
  const [state, setState] = useState<{ o: PageOutcome; key: number }>({
    o: NO_PAGE_OUTCOME,
    key: 0,
  });
  const setOutcome = useCallback(
    (next: PageOutcome | ((o: PageOutcome) => PageOutcome)) =>
      setState((s) => {
        const o = typeof next === "function" ? next(s.o) : next;
        return o === s.o ? s : { o, key: s.key + 1 };
      }),
    [],
  );
  return { outcome: state.o, outcomeKey: state.key, setOutcome };
}

/**
 * The FormOutcome for a page outcome. `stale` (a save refused because the files changed since they were read, spec
 * §8.3) shows the stale-write copy with Reload, over anything else.
 */
export function toFormOutcome(
  o: PageOutcome,
  outcomeKey: number,
  { stale = false, notice, onReload }: { stale?: boolean; notice?: string; onReload(): void },
): { outcome: Outcome; shown: boolean } {
  const outcome: Outcome = { outcomeKey, notice };
  if (stale) {
    outcome.error = CONFIG_PAGE_COPY.stale;
    outcome.action = (
      <Button type="button" variant="ghost" size="xs" onClick={onReload}>
        {CONFIG_PAGE_COPY.reload}
      </Button>
    );
    return { outcome, shown: true };
  }
  if (o.kind === "saved" || o.kind === "discarded") outcome.success = o.text;
  if (o.kind === "error") outcome.error = o.text;
  return { outcome, shown: o.kind !== "none" };
}

/**
 * The outcome line's reorder sentence (spec §13.3): "Reordering changes N values: A, B." from `capabilityChanges`
 * over the saved view and the same layers in the draft's kit order (agent.yaml's or profile.yaml's `kits:`), computed
 * here, client-side. Key names only; undefined when the draft's order changes nothing.
 */
export function useReorderLine(
  yamlText: string,
  capabilities: CapabilityView | null,
): string | undefined {
  return useMemo(() => {
    if (!capabilities) return undefined;
    const kits = kitNames(readYamlRecord(yamlText)?.kits);
    return reorderSentence(kitReorderChanges(capabilities, kits));
  }, [yamlText, capabilities]);
}

/** The notices of one outcome line, as one sentence run; undefined when there are none. */
export const joinNotices = (...parts: (string | undefined)[]): string | undefined =>
  parts.filter(Boolean).join(" ") || undefined;
