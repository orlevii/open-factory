import { act, renderHook } from "@testing-library/react";
import type { FocusEvent } from "react";
import { expect, test } from "vitest";
import { useHeldList, useHold } from "./use-held-list";

type Row = { id: string; n: number; read?: boolean };
const keyOf = (r: Row) => r.id;
const gone = (r: Row): Row => ({ ...r, n: 0, read: true });
const row = (id: string, n = 1): Row => ({ id, n });
const ids = (rows: readonly Row[]) => rows.map((r) => r.id);
const leaving = (to: Node | null) =>
  ({ currentTarget: document.body, relatedTarget: to }) as unknown as FocusEvent;

function setup(first: Row[]) {
  const view = renderHook(({ live }) => useHeldList(live, keyOf, gone), {
    initialProps: { live: first },
  });
  return { ...view, set: (live: Row[]) => view.rerender({ live }) };
}

test("not held, the list is the live one", () => {
  const h = setup([row("a"), row("b")]);
  h.set([row("c"), row("a")]);
  expect(ids(h.result.current.rows)).toEqual(["c", "a"]);
  expect(h.result.current.held).toBe(false);
});

test("held by the pointer: a removal, a re-sort and an insertion wait; data stays live", () => {
  const h = setup([row("a", 1), row("b", 2), row("c", 3)]);
  act(() => h.result.current.handlers.onPointerEnter());
  expect(h.result.current.held).toBe(true);
  // b is read (gone), c moved to the top with a new count, d is new.
  h.set([row("d"), row("c", 4), row("a", 1)]);
  expect(ids(h.result.current.rows)).toEqual(["a", "b", "c"]);
  expect(h.result.current.rows[1]).toMatchObject({ id: "b", n: 0, read: true });
  expect(h.result.current.rows[2]).toMatchObject({ id: "c", n: 4 });
  act(() => h.result.current.handlers.onPointerLeave());
  expect(ids(h.result.current.rows)).toEqual(["d", "c", "a"]);
});

test("it is released only when the pointer and the focus are both out", () => {
  const h = setup([row("a"), row("b")]);
  act(() => h.result.current.handlers.onPointerEnter());
  act(() => h.result.current.handlers.onFocus());
  act(() => h.result.current.handlers.onPointerLeave());
  expect(h.result.current.held).toBe(true);
  act(() => h.result.current.handlers.onBlur(leaving(null)));
  expect(h.result.current.held).toBe(false);
});

test("focus moving between the list's own rows does not release it", () => {
  const h = setup([row("a")]);
  act(() => h.result.current.handlers.onFocus());
  act(() => h.result.current.handlers.onBlur(leaving(document.body)));
  expect(h.result.current.held).toBe(true);
});

test("a new hold takes the order as it is then, not the earlier one", () => {
  const h = setup([row("a"), row("b")]);
  act(() => h.result.current.handlers.onPointerEnter());
  act(() => h.result.current.handlers.onPointerLeave());
  h.set([row("b"), row("a")]);
  act(() => h.result.current.handlers.onPointerEnter());
  h.set([row("a"), row("b")]);
  expect(ids(h.result.current.rows)).toEqual(["b", "a"]);
});

test("the pinned row is shown at once even when it appeared while holding", () => {
  const view = renderHook(
    ({ live, pinned }: { live: Row[]; pinned: string | undefined }) =>
      useHeldList(live, keyOf, gone, pinned),
    { initialProps: { live: [row("a"), row("b")], pinned: undefined as string | undefined } },
  );
  act(() => view.result.current.handlers.onPointerEnter());
  view.rerender({ live: [row("c"), row("a"), row("b")], pinned: "c" });
  expect(ids(view.result.current.rows)).toEqual(["c", "a", "b"]);
  view.rerender({ live: [row("d"), row("c"), row("a"), row("b")], pinned: "c" });
  expect(ids(view.result.current.rows)).toEqual(["c", "a", "b"]);
});

test("a released key skips the hold: it joins a held list at once, and its removal is not held", () => {
  const view = renderHook(
    ({ live, released }) => useHeldList(live, keyOf, gone, undefined, released),
    { initialProps: { live: [row("a"), row("b")], released: new Set<string>() } },
  );
  act(() => view.result.current.handlers.onPointerEnter());
  const released = new Set(["z", "b"]);
  view.rerender({ live: [row("z"), row("a")], released });
  // z (new) shows at once; b (gone) is dropped instead of shown as read.
  expect(ids(view.result.current.rows)).toEqual(["z", "a"]);
  // A key not released is still held back.
  view.rerender({ live: [row("y"), row("z"), row("a")], released });
  expect(ids(view.result.current.rows)).toEqual(["z", "a"]);
});

// B5: one hold shared by several lists (a parent's Branches section holds its live and archived lists together).
test("lists sharing one hold are both held while the pointer is anywhere in their container", () => {
  const view = renderHook(
    ({ a, b }: { a: Row[]; b: Row[] }) => {
      const hold = useHold();
      return {
        hold,
        a: useHeldList(a, keyOf, gone, undefined, undefined, hold),
        b: useHeldList(b, keyOf, gone, undefined, undefined, hold),
      };
    },
    { initialProps: { a: [row("a1")], b: [row("b1")] } },
  );
  act(() => view.result.current.hold.handlers.onPointerEnter());
  view.rerender({ a: [row("a2"), row("a1")], b: [] });
  expect(ids(view.result.current.a.rows)).toEqual(["a1"]);
  expect(ids(view.result.current.b.rows)).toEqual(["b1"]);
  act(() => view.result.current.hold.handlers.onPointerLeave());
  expect(ids(view.result.current.a.rows)).toEqual(["a2", "a1"]);
  expect(ids(view.result.current.b.rows)).toEqual([]);
});

test("a list that mounts while its shared hold is on shows its rows, held from there", () => {
  const view = renderHook(
    ({ show, live }: { show: boolean; live: Row[] }) => {
      const hold = useHold();
      return { hold, show, live };
    },
    { initialProps: { show: false, live: [row("a")] } },
  );
  act(() => view.result.current.hold.handlers.onPointerEnter());
  const hold = view.result.current.hold;
  const list = renderHook(
    ({ live }) => useHeldList(live, keyOf, gone, undefined, undefined, hold),
    {
      initialProps: { live: [row("a"), row("b")] },
    },
  );
  expect(ids(list.result.current.rows)).toEqual(["a", "b"]);
  list.rerender({ live: [row("c"), row("a"), row("b")] });
  expect(ids(list.result.current.rows)).toEqual(["a", "b"]);
});

test("focus that left the document with its node (the focused row unmounted) is no longer holding: the next read applies", () => {
  const box = document.createElement("div");
  const button = document.createElement("button");
  box.append(button);
  document.body.append(box);
  const h = setup([row("a"), row("b")]);
  button.focus();
  act(() => h.result.current.handlers.onFocus({ currentTarget: box } as unknown as FocusEvent));
  expect(h.result.current.held).toBe(true);
  // The focused row goes, firing no blur: focus falls to the body.
  button.remove();
  h.set([row("b")]);
  expect(h.result.current.held).toBe(false);
  expect(ids(h.result.current.rows)).toEqual(["b"]);
  box.remove();
});

test("focus inside a portal outside the section (a row's open menu) keeps the hold; focus falling to the body ends it", () => {
  const box = document.createElement("div");
  const inside = document.createElement("button");
  box.append(inside);
  const portal = document.createElement("div");
  const item = document.createElement("button");
  portal.append(item);
  document.body.append(box, portal);
  const h = setup([row("a"), row("b")]);
  inside.focus();
  act(() => h.result.current.handlers.onFocus({ currentTarget: box } as unknown as FocusEvent));
  expect(h.result.current.held).toBe(true);
  // The ⋯ menu opens: focus is on its item, outside the section's DOM. The hold stays.
  item.focus();
  h.set([row("b")]);
  expect(h.result.current.held).toBe(true);
  expect(ids(h.result.current.rows)).toEqual(["a", "b"]);
  // The menu goes with focus: it falls to the body, and the next read applies.
  item.remove();
  h.set([row("b"), row("c")]);
  expect(h.result.current.held).toBe(false);
  box.remove();
  portal.remove();
});
