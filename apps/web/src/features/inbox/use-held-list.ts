import { type FocusEvent, useCallback, useLayoutEffect, useMemo, useRef, useState } from "react";

/** The handlers to spread on the element that holds (the list, or a container of several lists). */
export type HoldHandlers = {
  onPointerEnter(): void;
  onPointerLeave(): void;
  onFocus(e?: FocusEvent): void;
  onBlur(e: FocusEvent): void;
};

/**
 * Whether the pointer or focus is inside an element (DESIGN Motion, I1 §6.7), for the lists it holds still. `epoch`
 * counts the holds begun, so each list takes its order once per hold. `recheck` ends a focus hold whose focused node
 * left the document with no blur (a row that unmounted while focused): focus fell to the body, so it has left.
 */
export type Hold = {
  held: boolean;
  epoch: number;
  handlers: HoldHandlers;
  recheck(): void;
};

/** One hold, to share between the lists inside one element (a parent's Branches section: its live and archived). */
export function useHold(): Hold {
  const [held, setHeld] = useState(false);
  const [epoch, setEpoch] = useState(0);
  const pointer = useRef(false);
  const focus = useRef(false);
  // The element focus came into: a focus hold lasts only while it contains the focused node.
  const box = useRef<Element | null>(null);

  const enter = useCallback(() => {
    if (!pointer.current && !focus.current) {
      setEpoch((n) => n + 1);
      setHeld(true);
    }
  }, []);
  const leave = useCallback(() => {
    if (!pointer.current && !focus.current) setHeld(false);
  }, []);
  const handlers = useMemo<HoldHandlers>(
    () => ({
      onPointerEnter() {
        enter();
        pointer.current = true;
      },
      onPointerLeave() {
        pointer.current = false;
        leave();
      },
      onFocus(e) {
        enter();
        focus.current = true;
        if (e) box.current = e.currentTarget;
      },
      onBlur(e) {
        // Focus moving between the element's own rows is not leaving it.
        if (e.currentTarget.contains(e.relatedTarget as Node | null)) return;
        focus.current = false;
        leave();
      },
    }),
    [enter, leave],
  );
  const recheck = useCallback(() => {
    if (!focus.current || !box.current) return;
    // Focus elsewhere (a row menu's portal) is still a hold; only focus that fell out (to the body) ends it.
    const at = document.activeElement;
    if (at && at !== document.body && at.isConnected) return;
    focus.current = false;
    leave();
  }, [leave]);
  return { held, epoch, handlers, recheck };
}

/**
 * A live list that never moves under you (DESIGN Motion, I1 §6.7): while the pointer or focus is inside
 * it, rows are not removed, re-sorted or inserted. Their data stays live, by key. Once both have left,
 * the list is the live one again, applied at once.
 *
 * Only the hold is state. The order to hold is the keys as they stood when holding began (or as the list
 * mounted, inside a hold already on). A held row the live list no longer has shows as `gone(lastSeen)`
 * (a read chat: read, with no count). Nothing is copied into state by an effect. `pinned` (the selected
 * row) is never held back: a row that appears for it while holding shows at once. `shared` is a hold
 * several lists use (`useHold`); without one the list holds on its own handlers.
 */
export function useHeldList<T>(
  live: readonly T[],
  keyOf: (row: T) => string,
  gone: (last: T) => T,
  /** A key that is always a row: shown at the top even when it was not in the list as holding began. */
  pinned?: string,
  /**
   * Keys the person moved on purpose (a pressed Restore): they skip the hold. One that is in the live list
   * shows at once at the top, and one that left it is dropped rather than held as `gone`.
   */
  released?: ReadonlySet<string>,
  shared?: Hold,
): { rows: readonly T[]; held: boolean; handlers: HoldHandlers } {
  const own = useHold();
  const { held, epoch, handlers, recheck } = shared ?? own;
  // What was read last, by key: the order to hold, and the rows a refetch dropped.
  const seen = useRef(new Map<string, T>());
  const order = useRef<readonly string[]>([]);
  // The hold `order` was taken for, and the rows as last rendered (the order a new hold keeps).
  const orderOf = useRef(-1);
  const shown = useRef(live);

  // A read that arrives after the focused row unmounted applies: focus has left.
  // biome-ignore lint/correctness/useExhaustiveDependencies: checked on each new read (`live`)
  useLayoutEffect(() => {
    recheck();
  }, [live, recheck]);

  // `seen` and `order` are caches of what was last read, written here because the rows below need them in
  // this same render; each write is idempotent for a given hold and read, so repeating it is harmless.
  const rows = useMemo(() => {
    const byKey = new Map(live.map((r) => [keyOf(r), r]));
    if (!held) {
      seen.current = byKey;
      return live;
    }
    if (orderOf.current !== epoch) {
      // Holding began since the last render: the order is the rows as they were last shown.
      orderOf.current = epoch;
      order.current = shown.current.map(keyOf);
      for (const r of shown.current) seen.current.set(keyOf(r), r);
    }
    for (const [k, r] of byKey) seen.current.set(k, r);
    const out: T[] = [];
    for (const k of order.current) {
      const row = byKey.get(k);
      if (row) out.push(row);
      else if (!released?.has(k)) {
        const last = seen.current.get(k);
        if (last) out.push(gone(last));
      }
    }
    const inOrder = new Set(order.current);
    const extra: T[] = [];
    const add = (k: string) => {
      const r = byKey.get(k);
      if (r && !inOrder.has(k) && !extra.includes(r)) extra.push(r);
    };
    if (pinned !== undefined) add(pinned);
    if (released) for (const k of released) add(k);
    return extra.length > 0 ? [...extra, ...out] : out;
  }, [live, held, epoch, keyOf, gone, pinned, released]);
  useLayoutEffect(() => {
    shown.current = rows;
  }, [rows]);
  return { rows, held, handlers };
}
