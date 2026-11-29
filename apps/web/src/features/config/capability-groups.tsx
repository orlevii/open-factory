import type { CapabilityView, CapabilityViewKit, LayerSource } from "@open-factory/shared";
import { type ReactNode, useCallback, useId, useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import { CAPABILITY_COPY, sectionTotals } from "./messages";
import { OverrideDisclosure } from "./override-disclosure";
import { useConfigScope } from "./scope";

const OWN: LayerSource = { kind: "own" };

type Kind = "env" | "mcpServers" | "skills" | "projects";
/** A view entry's value for one section. */
export type ValueOf<K extends Kind> = CapabilityView[K][number]["value"];
/** One layer's value for a key. */
export type LayerValue<V> = { source: LayerSource; value: V };
/** A key a kit (or `default`) wins: its value and source, and what it overrides, oldest first. */
export type KitWinner<V> = LayerValue<V> & { key: string; overridden: LayerValue<V>[] };

type ViewEntry<V> = LayerValue<V> & { key: string; overridden: LayerValue<V>[] };

/**
 * One section's effective list, split for the two groups (spec §13.3). Derived from the saved view and the draft's own
 * keys, so it follows every edit without being stored:
 * - `fromKits`: the keys the draft doesn't set, each with its winning kit layer and what that overrides, in winner layer
 *   order (`default`, then the kits as listed) and then by name. An own value the draft dropped hands its key back to
 *   the last kit that sets it.
 * - `upstream`: per key, every kit layer that sets it, oldest first: what an own value overrides.
 */
export type KitGroup<V> = {
  fromKits: KitWinner<V>[];
  upstream: ReadonlyMap<string, LayerValue<V>[]>;
  /** Rows (own and from kits) whose value overrides another layer's. */
  overridden: number;
};

export function kitGroup<V>(
  entries: readonly ViewEntry<V>[],
  kits: readonly CapabilityViewKit[],
  ownKeys: ReadonlySet<string>,
): KitGroup<V> {
  const rank = (s: LayerSource) => {
    if (s.kind === "default") return 0;
    if (s.kind === "own") return Number.POSITIVE_INFINITY;
    return 1 + kits.findIndex((k) => k.source.kind === "kit" && k.source.name === s.name);
  };
  const upstream = new Map<string, LayerValue<V>[]>();
  const fromKits: (KitWinner<V> & { rank: number })[] = [];
  let overridden = 0;
  for (const e of entries) {
    const layers = [...e.overridden, { source: e.source, value: e.value }].filter(
      (l) => l.source.kind !== "own",
    );
    if (layers.length === 0) continue;
    upstream.set(e.key, layers);
    if (ownKeys.has(e.key)) {
      overridden += 1;
      continue;
    }
    const win = layers[layers.length - 1] as LayerValue<V>;
    const rest = layers.slice(0, -1);
    if (rest.length > 0) overridden += 1;
    fromKits.push({ key: e.key, ...win, overridden: rest, rank: rank(win.source) });
  }
  fromKits.sort((a, b) => a.rank - b.rank || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
  return { fromKits: fromKits.map(({ rank: _rank, ...w }) => w), upstream, overridden };
}

/**
 * The section's kit group, or null when the form has no view (the kit editor: every row is "this kit"; or files that
 * don't parse). `ownKeys` must be stable while the draft's keys are.
 */
export function useKitGroup<K extends Kind>(
  kind: K,
  ownKeys: ReadonlySet<string>,
): KitGroup<ValueOf<K>> | null {
  const view = useConfigScope().state.capabilities;
  return useMemo(
    () =>
      view ? kitGroup(view[kind] as unknown as ViewEntry<ValueOf<K>>[], view.kits, ownKeys) : null,
    [view, kind, ownKeys],
  );
}

/** The section label's totals (spec §13.3): "· 6 · 1 overridden", after the section's title. */
export function SectionTotals({ own, group }: { own: number; group: KitGroup<unknown> | null }) {
  return (
    <span className="text-[0.9375rem] text-muted-foreground">
      {sectionTotals(own + (group?.fromKits.length ?? 0), group?.overridden ?? 0)}
    </span>
  );
}

const COLLAPSED = 8;

/**
 * "From kits · n" (spec §13.3): read-only, full contrast, collapsed past 8 with Show all. Show all stays open for as long
 * as the section lives. Nothing renders when no kit sets a key the draft doesn't.
 */
export function FromKits<V>({
  entries,
  children,
}: {
  entries: readonly KitWinner<V>[];
  /** One row per winner (a `CapabilityRow`). */
  children: (entry: KitWinner<V>) => ReactNode;
}) {
  const [all, setAll] = useState(false);
  const labelId = useId();
  if (entries.length === 0) return null;
  const shown = all ? entries : entries.slice(0, COLLAPSED);
  return (
    <div className="grid gap-1">
      <p id={labelId} className="flex min-h-7 items-center text-[0.8125rem] text-muted-foreground">
        {CAPABILITY_COPY.fromKits} · {entries.length}
      </p>
      <ul aria-labelledby={labelId} className="grid">
        {shown.map((e) => children(e))}
      </ul>
      {shown.length < entries.length ? (
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="justify-self-start"
          onClick={() => setAll(true)}
        >
          {CAPABILITY_COPY.showAll}
        </Button>
      ) : null}
    </div>
  );
}

/**
 * An own row's line 2, by key: "this agent · overrides kit github ▸" when kits set the same key, else null. Stable while
 * the group is (`describe`, a layer's value in the disclosure, must be stable too): the rows are memoised.
 */
export function useOwnSource<V>(
  group: KitGroup<V> | null,
  describe: (v: V) => ReactNode,
): (key: string) => ReactNode {
  const { ownGroup } = useConfigScope().meta;
  return useCallback(
    (key: string) => {
      const layers = group?.upstream.get(key);
      if (!layers?.length) return null;
      return (
        <OverrideDisclosure
          subject={key}
          source={OWN}
          sourceLabel={ownGroup.toLowerCase()}
          ownGroup={ownGroup}
          overridden={layers.map((l) => ({ source: l.source, value: describe(l.value) }))}
        />
      );
    },
    [group, describe, ownGroup],
  );
}
