import type { ChatRow } from "@brownie/shared";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import {
  type KeyboardEvent,
  type MouseEvent,
  type PointerEvent,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { EmptyState } from "@/components/empty-state";
import { ErrorLine } from "@/components/error-line";
import { Button } from "@/components/ui/button";
import { MEET_CHIEF, useChiefOfStaff } from "@/features/chief-of-staff/chief";
import { InstallStrip } from "@/features/install/install-strip";
import { NotifyStrip } from "@/features/notifications/notify-strip";
import { requestComposerFocus } from "@/features/session/session-commands";
import { useEmbedded } from "@/lib/embedded";
import { onRowKeyDown } from "@/lib/row-nav";
import { runInstantOn } from "@/lib/run-instant";
import { sessionQueryOptions } from "@/lib/session";
import { shouldIgnore } from "@/lib/shortcuts";
import { PREFETCH_REST_MS } from "@/lib/timing";
import {
  chatRefOf,
  chatRowId,
  type InboxItem,
  type InboxView,
  prefetchChat,
  prefetchPane,
  useHasHidden,
  useInbox,
  useInboxChats,
  useOpenItem,
} from "./api";
import { ChatInboxRow } from "./chat-row";
import { InboxRow } from "./inbox-row";
import { useHeldList } from "./use-held-list";

const plainClick = (e: MouseEvent) =>
  e.type === "click" && e.button === 0 && !(e.metaKey || e.ctrlKey || e.shiftKey || e.altKey);

/** A row of the list: an unread chat or an item, in one order by time. */
type Row =
  | { kind: "chat"; id: string; at: string; chat: ChatRow }
  | { kind: "item"; id: string; at: string; item: InboxItem };

/** The nearest ancestor that scrolls itself (the two-pane list column), or null when the page scrolls. */
function scrollParent(el: HTMLElement | null): HTMLElement | null {
  for (let p = el?.parentElement; p; p = p.parentElement)
    if (/auto|scroll/.test(getComputedStyle(p).overflowY)) return p;
  return null;
}

const rowKey = (r: Row) => r.id;
/** A row the live list dropped, still on screen while held: read, with no count. */
const asRead = (r: Row): Row =>
  r.kind !== "item"
    ? { ...r, chat: { ...r.chat, unread: 0 } }
    : { ...r, item: { ...r.item, read: true } };
const NO_ITEMS: InboxItem[] = [];
const UNDERLINE =
  "underline decoration-current/40 underline-offset-4 transition-colors duration-150 hover:decoration-signal";

/** The live list is empty but read items are hidden: say so, and offer them (focus lands on the toggle). */
function CaughtUp() {
  return (
    <EmptyState
      inRows
      text={
        <span className="leading-[1.125rem]">
          <span className="block">You're all caught up.</span>
          <span className="block">
            Read items are hidden.{" "}
            <Link
              to="/inbox"
              search={(s: { item?: string | undefined; read?: boolean | undefined }) => ({
                ...s,
                read: true,
              })}
              state={{ inboxFocusShowRead: true }}
              className={UNDERLINE}
            >
              Show read
            </Link>
          </span>
        </span>
      }
    />
  );
}

/**
 * The chats and the items by time, newest first. While more pages exist, a chat older than the oldest
 * loaded item waits until a page reaches its time (I1 §6.7).
 */
function interleave(
  chats: readonly ChatRow[],
  loaded: readonly InboxItem[],
  more: boolean,
  extra?: InboxItem,
): Row[] {
  // The cutoff is the oldest LOADED item; the selected item's fallback sorts into its own slot below.
  const oldest = more ? loaded.at(-1)?.createdAt : undefined;
  const items = extra ? [...loaded, extra] : loaded;
  const rows: Row[] = [];
  for (const chat of chats)
    if (oldest === undefined || chat.latest.createdAt >= oldest)
      rows.push({ kind: "chat", id: chatRowId(chat.agent.ref), at: chat.latest.createdAt, chat });
  for (const item of items) rows.push({ kind: "item", id: item.id, at: item.createdAt, item });
  return rows.sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : 0));
}

/** The Inbox: a plain list of links, one per unread chat and per item sent to a human (and Brownie
 *  items), newest first. Arrow keys also move between rows; Tab reaches every row link as usual.
 *  With `onSelect` (the two-pane layout) a plain click, Enter or Space selects a row (push); an item is
 *  marked read at once, a chat by the pane after INBOX_DWELL_MS. `j`/`k` move the selection (replace).
 *  Enter or `r` on a chat row also moves focus to the pane's composer. While the pointer or focus is in
 *  the list, rows are not removed, re-sorted or inserted (`useHeldList`). */
/** The install and notify suggestions: the shell owns both when embedded, so none is drawn. */
function Suggestions({ ruled }: { ruled?: boolean }) {
  if (useEmbedded()) return null;
  return (
    <>
      <InstallStrip ruled={ruled} />
      <NotifyStrip ruled={ruled} />
    </>
  );
}

export function InboxList({
  view = "live",
  selectedId,
  selectedChat,
  selectedItem,
  onSelect,
}: {
  /** "live" hides read items; "all" is Show read. */
  view?: InboxView;
  selectedId?: string;
  /** The selected chat when it has nothing unread (a reload, Back): a read row that keeps its place. */
  selectedChat?: ChatRow | undefined;
  /** The selected item when the list doesn't have it (a deep link, or a refetch dropped it): a read row. */
  selectedItem?: InboxItem | undefined;
  onSelect?: (id: string, replace: boolean) => void;
}) {
  const q = useInbox(view);
  const qc = useQueryClient();
  const open = useOpenItem();
  const viewer = useQuery(sessionQueryOptions).data?.user.handle;
  const chief = useChiefOfStaff();
  const hasHidden = useHasHidden();
  const items = q.data ?? NO_ITEMS;
  const loaded = q.data !== undefined;
  const chats = useInboxChats(view);
  const list = useRef<HTMLUListElement>(null);
  // The rows' times are relative to the minute: a number, so a selection doesn't re-render every row.
  const now = Math.floor(Date.now() / 60_000) * 60_000;

  // The selected chat stays a row once it has been read (or never was unread): the last row seen, else
  // the one the route builds, shown read. The ref is written during render because the same render reads
  // it (an effect would show one frame without the row); the write is idempotent.
  const selectedRef = chatRefOf(selectedId);
  const lastSelected = useRef<ChatRow>(undefined);
  const inList = selectedRef ? chats.find((c) => c.agent.ref === selectedRef) : undefined;
  if (inList) lastSelected.current = inList;
  else if (lastSelected.current?.agent.ref !== selectedRef) lastSelected.current = undefined;

  // The same for the selected item (designer B2): the last row seen, else the one the route has, shown read in its
  // own time slot, so reading it (which drops it from the live list) never takes it away while it is open.
  const itemInList =
    selectedId && !selectedRef ? items.find((i) => i.id === selectedId) : undefined;
  const lastSelectedItem = useRef<InboxItem>(undefined);
  if (itemInList) lastSelectedItem.current = itemInList;
  else if (lastSelectedItem.current?.id !== selectedId) lastSelectedItem.current = undefined;

  const live = useMemo(() => {
    const shown = [...chats];
    const fallback = lastSelected.current ?? selectedChat;
    if (selectedRef && !inList && fallback?.agent.ref === selectedRef)
      shown.push({ ...fallback, unread: 0 });
    const itemFallback = lastSelectedItem.current ?? selectedItem;
    const extra =
      selectedId && !selectedRef && !itemInList && itemFallback?.id === selectedId
        ? { ...itemFallback, read: true }
        : undefined;
    return interleave(shown, items, q.hasNextPage, extra);
  }, [
    chats,
    items,
    q.hasNextPage,
    selectedRef,
    inList,
    selectedChat,
    selectedId,
    itemInList,
    selectedItem,
  ]);
  const held = useHeldList(live, rowKey, asRead, selectedId);
  const rows = held.rows;

  // Read by timers when they fire, so they never act on a stale row (one read since, or gone).
  const latest = useRef(rows);
  useEffect(() => {
    latest.current = rows;
  }, [rows]);
  const byId = (id: string) => latest.current.find((r) => r.id === id);

  // The pane data of the neighbours once the selection has rested, and of a row once the pointer has
  // rested on it (a plain click selects, so the link's own route preload is off).
  const warm = useCallback(
    (id: string | undefined) => {
      const n = id ? latest.current.find((r) => r.id === id) : undefined;
      if (n?.kind === "item") prefetchPane(qc, n.item);
      else if (n?.kind === "chat") prefetchChat(qc, n.chat.agent.ref);
    },
    [qc],
  );
  const index = selectedId ? rows.findIndex((r) => r.id === selectedId) : -1;
  // A selection the list didn't make (`/inbox?item=`, Back) may sit below the fold: its row scrolls to the middle
  // once, when it first shows, so it is found with its neighbours around it. A click, Enter, Space, `r` or `j`/`k` selects a
  // row already in view, so "nearest" leaves the list where it is.
  const scrolledFor = useRef<string>(undefined);
  const selectedHere = useRef<string>(undefined);
  const select = useCallback(
    (id: string, replace: boolean) => {
      selectedHere.current = id;
      onSelect?.(id, replace);
    },
    [onSelect],
  );
  useEffect(() => {
    if (!selectedId || index < 0 || scrolledFor.current === selectedId) return;
    scrolledFor.current = selectedId;
    const block = selectedHere.current === selectedId ? "nearest" : "center";
    selectedHere.current = undefined; // a later Back or Forward to the same row is not the list's
    const links = list.current?.querySelectorAll<HTMLElement>("a[data-inbox-id]") ?? [];
    [...links].find((a) => a.dataset.inboxId === selectedId)?.scrollIntoView?.({ block });
  }, [selectedId, index]);
  // A view change swaps the list instantly: the selected row stays in view if the new list has it, else the list
  // goes to the top. Armed on the change, done once the new list's rows are there.
  const shownView = useRef(view);
  const armed = useRef<InboxView>(undefined);
  if (shownView.current !== view) {
    shownView.current = view;
    armed.current = view;
  }
  useEffect(() => {
    if (armed.current !== view || !loaded) return;
    armed.current = undefined;
    const links = [...(list.current?.querySelectorAll<HTMLElement>("a[data-inbox-id]") ?? [])];
    const selected = selectedId ? links.find((a) => a.dataset.inboxId === selectedId) : undefined;
    if (selected) {
      selected.scrollIntoView?.({ block: "nearest" });
      return;
    }
    const scroller = scrollParent(list.current);
    if (scroller) scroller.scrollTop = 0;
    else window.scrollTo?.({ top: 0 });
  }, [view, loaded, selectedId]);
  const prevId = index > 0 ? rows[index - 1]?.id : undefined;
  const nextId = index >= 0 ? rows[index + 1]?.id : undefined;
  useEffect(() => {
    if (!prevId && !nextId) return;
    const timer = setTimeout(() => {
      warm(prevId);
      warm(nextId);
    }, PREFETCH_REST_MS);
    return () => clearTimeout(timer);
  }, [prevId, nextId, warm]);
  const hover = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(hover.current), []);
  const onPointerOver = (e: PointerEvent<HTMLUListElement>) => {
    clearTimeout(hover.current);
    const id = (e.target as Element).closest<HTMLElement>("a[data-inbox-id]")?.dataset.inboxId;
    if (id) hover.current = setTimeout(() => warm(id), PREFETCH_REST_MS);
  };

  const onOpen = useCallback(
    (item: InboxItem, e: MouseEvent) => {
      if (onSelect && plainClick(e)) {
        e.preventDefault();
        select(item.id, false);
      }
      open(item);
    },
    [onSelect, open, select],
  );

  const onOpenChat = useCallback(
    (agentRef: string, e: MouseEvent) => {
      if (onSelect && plainClick(e)) {
        e.preventDefault();
        select(chatRowId(agentRef), false);
      }
    },
    [onSelect, select],
  );

  const onKeyDown = (e: KeyboardEvent<HTMLUListElement>) => {
    const row = onRowKeyDown(e);
    if (!onSelect || !list.current) return;
    const el = list.current;
    if (row && (e.key === "j" || e.key === "k")) {
      const id = row.dataset.inboxId;
      if (!id || id === selectedId) return;
      runInstantOn(el, () => select(id, true));
      return;
    }
    if (!(e.target instanceof HTMLAnchorElement) || shouldIgnore(e.nativeEvent)) return;
    const target = byId(e.target.dataset.inboxId ?? "");
    if (!target) return;
    // On a chat, Enter and `r` also move focus to the pane's composer (it never takes it by itself).
    if (target.kind === "chat" && (e.key === "Enter" || e.key === "r")) {
      requestComposerFocus(target.chat.agent.ref);
      if (e.key === "Enter") return; // the link's own click selects it
      e.preventDefault();
      runInstantOn(el, () => select(target.id, false));
      return;
    }
    // Space selects the focused row, as Enter does (the shortcuts sheet's "Select or peek row").
    if (e.key === " ") {
      e.preventDefault();
      runInstantOn(el, () => select(target.id, false));
      if (target.kind === "item") open(target.item);
    }
  };
  // Pending focus, set only once a fetch has settled successfully: the control that was pressed may
  // have unmounted. A row id means "the row after it" (the last row when nothing new arrived);
  // "first" is the first row. Never armed by an error, so a later refetch can't steal focus.
  const [focusAfter, setFocusAfter] = useState<string | "first" | null>(null);
  useEffect(() => {
    if (focusAfter === null) return;
    setFocusAfter(null);
    const links = [...(list.current?.querySelectorAll<HTMLElement>("a") ?? [])];
    const i =
      focusAfter === "first" ? 0 : links.findIndex((l) => l.dataset.inboxId === focusAfter) + 1;
    (links[i] ?? links.at(-1))?.focus();
  }, [focusAfter]);

  if (!loaded)
    return q.isError ? (
      <ErrorLine
        inRows
        text="Couldn't load the inbox."
        onRetry={() =>
          void q.refetch().then((r) => {
            if (r.isSuccess) setFocusAfter("first");
          })
        }
      />
    ) : null;
  if (rows.length === 0)
    return (
      <div className="grid gap-4">
        <Suggestions ruled />
        {chief === null ? (
          // Design §6: the one reminder in the Inbox for a human who hasn't met their Chief of Staff (or skipped).
          <EmptyState
            inRows
            text={
              <Link to="/onboarding" search={{ step: 2 }} className={UNDERLINE}>
                {MEET_CHIEF}
              </Link>
            }
          />
        ) : view === "live" && hasHidden ? (
          <CaughtUp />
        ) : (
          <EmptyState inRows text="Nothing in your inbox." />
        )}
      </div>
    );

  const loadEarlier = () => {
    const last = items.at(-1)?.id;
    void q.fetchNextPage().then((r) => {
      if (r.isSuccess && last !== undefined) setFocusAfter(last);
    });
  };
  return (
    <div className="grid gap-4">
      <div className="grid gap-4">
        <Suggestions />
        <ul
          ref={list}
          aria-label="Inbox"
          onKeyDown={onKeyDown}
          onPointerOver={onPointerOver}
          {...held.handlers}
          onPointerLeave={() => {
            clearTimeout(hover.current);
            held.handlers.onPointerLeave();
          }}
          className="border-y border-border [overflow-anchor:auto]"
        >
          {rows.map((r) =>
            r.kind === "chat" ? (
              <ChatInboxRow
                key={r.id}
                row={r.chat}
                now={now}
                onOpen={onOpenChat}
                selected={r.id === selectedId}
                selectable={onSelect !== undefined}
              />
            ) : (
              <InboxRow
                key={r.id}
                item={r.item}
                now={now}
                onOpen={onOpen}
                selected={r.id === selectedId}
                selectable={onSelect !== undefined}
                viewer={viewer}
              />
            ),
          )}
        </ul>
        {q.isFetchNextPageError ? (
          <ErrorLine
            inRows
            text="Couldn't load earlier messages."
            onRetry={loadEarlier}
            autoFocus
          />
        ) : (
          q.hasNextPage && (
            <div>
              <Button variant="outline" onClick={loadEarlier} disabled={q.isFetchingNextPage}>
                Load earlier
              </Button>
            </div>
          )
        )}
      </div>
    </div>
  );
}
