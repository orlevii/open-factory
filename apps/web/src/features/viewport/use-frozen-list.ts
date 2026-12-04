import { useState } from "react";

/** A closed item's place, kept while the list is frozen. */
export type EmptySlot = { id: string; empty: true };

export const isEmptySlot = <T extends { id: string }>(x: T | EmptySlot): x is EmptySlot =>
  "empty" in x && x.empty === true;

/**
 * The live list rule (browser spec §8.4, design B8): while `frozen` (the pointer or focus is in the row),
 * the items keep their order and slots: an item that closes leaves an empty slot, and a new one joins at
 * the end, so a click never lands on a tab that moved under it. Each item is still the latest version of
 * itself. The new order applies when `frozen` turns false.
 */
export function useFrozenList<T extends { id: string }>(
  items: T[],
  frozen: boolean,
): (T | EmptySlot)[] {
  const [order, setOrder] = useState<string[] | null>(null);
  if (!frozen) {
    if (order !== null) setOrder(null);
    return items;
  }
  const kept = order ?? items.map((t) => t.id);
  const added = items.filter((t) => !kept.includes(t.id)).map((t) => t.id);
  const next = added.length > 0 ? [...kept, ...added] : kept;
  if (next !== order) setOrder(next);
  const byId = new Map(items.map((t) => [t.id, t]));
  return next.map((id) => byId.get(id) ?? { id, empty: true });
}
