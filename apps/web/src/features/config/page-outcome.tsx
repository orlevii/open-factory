import type { CapabilityView } from "@open-factory/shared";
import { useCallback, useMemo, useState } from "react";
import type { SaveBarOutcome } from "@/components/save-bar";
import { kitNames, kitReorderChanges, reorderSentence } from "./kit-order";
import { CONFIG_PAGE_COPY } from "./messages";
import { readYamlRecord } from "./yaml-record";

/** The outcome line of a page with one save (DESIGN.md → Page forms), shared by the agent page and the profile tab. */
export type PageOutcome =
  | { kind: "none" }
  | {
      kind: "saved";
      text: string /** What the save does now ("Restarting @dev when idle."). */;
      consequence?: string;
    }
  | { kind: "discarded"; text: string }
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
 * The save bar's outcome for a page outcome. `stale` (a save refused because the files changed since they were read,
 * spec §8.3) shows the stale-write copy with Reload, over anything else.
 */
export function toBarOutcome(
  o: PageOutcome,
  { stale = false, onReload }: { stale?: boolean; onReload(): void },
): SaveBarOutcome | undefined {
  if (stale) return { kind: "stale", text: CONFIG_PAGE_COPY.stale, onReload };
  switch (o.kind) {
    case "saved":
      return { kind: "saved", text: o.text, consequence: o.consequence };
    case "discarded":
      return { kind: "note", text: o.text };
    case "error":
      return { kind: "error", text: o.text };
    case "none":
      return undefined;
  }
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
