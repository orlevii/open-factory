import {
  ApiError,
  type ChatRow,
  inboxItemResponseSchema,
  type inboxItemSchema,
  inboxPageSchema,
  readAllResponseSchema,
  readFromResponseSchema,
  resumeLoopHoldResponseSchema,
  undoReadAllResponseSchema,
  unreadCountSchema,
} from "@brownie/shared";
import {
  type InfiniteData,
  infiniteQueryOptions,
  type QueryClient,
  queryOptions,
  useInfiniteQuery,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { useCallback, useMemo, useState } from "react";
import { z } from "zod";
import { chatQueryOptions } from "@/features/chat/api";
import { taskDetailOptions } from "@/features/tasks/api";
import { apiFetch } from "@/lib/api-fetch";

export type InboxItem = z.infer<typeof inboxItemSchema>;
type Page = z.infer<typeof inboxPageSchema>;

export const inboxQueryKey = ["inbox"] as const;
export const unreadQueryKey = ["inbox-unread"] as const;

/** Pages are merged by `id` (first occurrence wins), so a refetch that overlaps an older page, or a
 *  row that moved between pages, never shows twice. */
const flatten = (data: { pages: { items: InboxItem[] }[] }): InboxItem[] => {
  const seen = new Set<string>();
  return data.pages.flatMap((p) => p.items).filter((i) => !seen.has(i.id) && seen.add(i.id));
};

/** The Inbox's two views: the live list, and "Show read" (`all=true`: read items come back flagged `hidden`). */
export type InboxView = "live" | "all";
const allInboxQueryKey = [...inboxQueryKey, "all"] as const;
const VIEW_KEYS = [inboxQueryKey, allInboxQueryKey] as const;

export const inboxListOptions = (view: InboxView) =>
  infiniteQueryOptions({
    queryKey: view === "all" ? allInboxQueryKey : inboxQueryKey,
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam }) =>
      apiFetch(
        `/api/inbox?limit=50${view === "all" ? "&all=true" : ""}${pageParam ? `&before=${encodeURIComponent(pageParam)}` : ""}`,
        { schema: inboxPageSchema },
      ),
    getNextPageParam: (last) => last.nextCursor ?? undefined,
    select: flatten,
  });
export const inboxQueryOptions = inboxListOptions("live");

/** The Inbox as one infinite query keyed `["inbox"]` (`["inbox","all"]` for Show read); `inbox_changed`
 *  invalidates both. */
export const useInbox = (view: InboxView = "live") => useInfiniteQuery(inboxListOptions(view));

/** Whether read items are hidden from the live list (the first page says so); drives "Show read". */
export const useHasHidden = (): boolean =>
  useInfiniteQuery({
    ...inboxQueryOptions,
    select: (d: { pages: { hasHidden?: boolean | undefined }[] }) => d.pages[0]?.hasHidden ?? false,
  }).data ?? false;

/** A chat row's id in the list, the selection and `?item=`: the item ids are uuids, so they never collide. */
export const CHAT_ID_PREFIX = "chat:";
export const chatRowId = (agentRef: string) => `${CHAT_ID_PREFIX}${agentRef}`;
/** The agent ref of a `chat:<ref>` id, else undefined. */
export const chatRefOf = (id: string | undefined): string | undefined =>
  id?.startsWith(CHAT_ID_PREFIX) && id.length > CHAT_ID_PREFIX.length
    ? id.slice(CHAT_ID_PREFIX.length)
    : undefined;

const NO_CHATS: ChatRow[] = [];
/** The unread chats (only the first page carries them); structurally shared, so a refetch that changes
 *  nothing renders nothing. */
const chatsOf = (d: { pages: { chats?: ChatRow[] | undefined }[] }): ChatRow[] =>
  d.pages[0]?.chats ?? NO_CHATS;
export const useInboxChats = (view: InboxView = "live") =>
  useInfiniteQuery({ ...inboxListOptions(view), select: chatsOf }).data ?? NO_CHATS;

/** One item, for a `?item=` outside the loaded pages (the list's pages don't change). */
export const inboxItemOptions = (id: string) =>
  queryOptions({
    queryKey: [...inboxQueryKey, "item", id] as const,
    queryFn: () =>
      apiFetch(`/api/inbox/${encodeURIComponent(id)}`, { schema: inboxItemResponseSchema }).then(
        (r) => r.item,
      ),
  });

/** Warms what the reading pane shows for `item`: its task (a notice or a credential has nothing to fetch). */
export function prefetchPane(qc: QueryClient, item: InboxItem) {
  const link = item.link;
  switch (link.kind) {
    case "task":
      void qc.prefetchQuery(taskDetailOptions(link.key));
      return;
    case "session":
    case "credential":
      return;
    default: {
      const unhandled: never = link;
      return unhandled;
    }
  }
}

/** Warms a chat row's pane: the chat's newest page. */
export function prefetchChat(qc: QueryClient, ref: string) {
  if (qc.getQueryData(chatQueryOptions(ref).queryKey) === undefined)
    void qc.prefetchInfiniteQuery(chatQueryOptions(ref));
}

export type Unread = { count: number; byAgent: Record<string, number> };

export const unreadCountQueryOptions = queryOptions({
  queryKey: unreadQueryKey,
  queryFn: () => apiFetch("/api/inbox/unread-count", { schema: unreadCountSchema }),
  select: (d: Unread) => d.count,
});
/** The sidebar's count: refetched on `inbox_changed`, decremented optimistically when a row is opened. */
export const useUnreadCount = () => useQuery(unreadCountQueryOptions);

/** One agent's unread messages to the viewer; shares the cached count query, never mounts a fetch of its own. */
export const useUnreadByAgent = (ref: string): number =>
  useQuery({
    ...unreadCountQueryOptions,
    select: useCallback((d: Unread) => d.byAgent[ref] ?? 0, [ref]),
    refetchOnMount: false,
  }).data ?? 0;

const okSchema = z.object({ ok: z.literal(true) });
export const postRead = (id: string) =>
  apiFetch(`/api/inbox/${encodeURIComponent(id)}/read`, {
    method: "POST",
    body: {},
    schema: okSchema,
  });
export const postReadAll = (upTo: string) =>
  apiFetch("/api/inbox/read-all", {
    method: "POST",
    body: { upTo },
    schema: readAllResponseSchema,
  });
export const postReadFrom = (ref: string, upTo: string) =>
  apiFetch(`/api/inbox/read-from/${encodeURIComponent(ref)}`, {
    method: "POST",
    body: { upTo },
    schema: readFromResponseSchema,
  });
export const postUndoReadAll = (readAt: string) =>
  apiFetch("/api/inbox/read-all/undo", {
    method: "POST",
    body: { readAt },
    schema: undoReadAllResponseSchema,
  });

const fromAgent = (i: InboxItem) =>
  i.kind === "notice" && i.from.kind === "agent" ? i.from.ref : null;

/** Flips `read` for the given ids in every cached inbox view, and moves the unread count by `delta`. With `items`,
 *  each agent-sender's count moves too; without them `byAgent` is left for the refetch. */
export function useInboxCache() {
  const qc = useQueryClient();
  return useMemo(() => {
    const flipRows = (match: (i: InboxItem) => boolean, read: boolean) => {
      const flip = (items: InboxItem[]) => items.map((i) => (match(i) ? { ...i, read } : i));
      for (const key of VIEW_KEYS)
        qc.setQueryData<InfiniteData<Page>>(
          key,
          (d) => d && { ...d, pages: d.pages.map((p) => ({ ...p, items: flip(p.items) })) },
        );
    };
    return {
      setRead(ids: Set<string>, read: boolean, delta: number, items?: InboxItem[]) {
        flipRows((i) => ids.has(i.id), read);
        // The reading pane's own copy of an item outside the loaded pages, when there is one: it
        // turns (and, on a failed read, turns back) with the rows.
        for (const id of ids)
          qc.setQueryData(inboxItemOptions(id).queryKey, (i) => i && { ...i, read });
        const byAgent: Record<string, number> = {};
        for (const i of items ?? []) {
          const from = fromAgent(i);
          if (from) byAgent[from] = (byAgent[from] ?? 0) + (read ? -1 : 1);
        }
        qc.setQueryData<Unread>(unreadQueryKey, (c) => {
          if (!c) return c;
          const next = { ...c.byAgent };
          for (const [k, d] of Object.entries(byAgent)) next[k] = Math.max(0, (next[k] ?? 0) + d);
          return { ...c, count: Math.max(0, c.count + delta), byAgent: next };
        });
      },
      /** Mark all read, for the chats it covers: each chat's row goes to no count (or back to `counts`), its
       *  `byAgent` entry with it, and the total moves by their sum. */
      setChatsRead(counts: ReadonlyMap<string, number>, read: boolean) {
        let sum = 0;
        for (const n of counts.values()) sum += n;
        for (const key of VIEW_KEYS)
          qc.setQueryData<InfiniteData<Page>>(
            key,
            (d) =>
              d && {
                ...d,
                pages: d.pages.map((p) => ({
                  ...p,
                  ...(p.chats && {
                    chats: p.chats.map((c) =>
                      counts.has(c.agent.ref)
                        ? {
                            ...c,
                            unread: read ? 0 : Math.max(c.unread, counts.get(c.agent.ref) ?? 0),
                          }
                        : c,
                    ),
                  }),
                })),
              },
          );
        qc.setQueryData<Unread>(unreadQueryKey, (c) => {
          if (!c) return c;
          const byAgent = { ...c.byAgent };
          for (const [ref, n] of counts)
            byAgent[ref] = read ? 0 : Math.max(0, (byAgent[ref] ?? 0) + n);
          return { ...c, count: Math.max(0, c.count + (read ? -sum : sum)), byAgent };
        });
      },
      /** "Mark read" for one agent: its cached rows turn read and its count goes to zero. */
      readFrom(ref: string) {
        flipRows((i) => fromAgent(i) === ref, true);
        // The chat's row stays in the cache with no count; the list drops it when it can (a held list waits).
        for (const key of VIEW_KEYS)
          qc.setQueryData<InfiniteData<Page>>(
            key,
            (d) =>
              d && {
                ...d,
                pages: d.pages.map((p) =>
                  p.chats?.some((c) => c.agent.ref === ref)
                    ? {
                        ...p,
                        chats: p.chats.map((c) => (c.agent.ref === ref ? { ...c, unread: 0 } : c)),
                      }
                    : p,
                ),
              },
          );
        qc.setQueryData<Unread>(
          unreadQueryKey,
          (c) =>
            c && {
              ...c,
              count: Math.max(0, c.count - (c.byAgent[ref] ?? 0)),
              byAgent: { ...c.byAgent, [ref]: 0 },
            },
        );
      },
      refetch() {
        for (const key of [inboxQueryKey, unreadQueryKey])
          void qc.invalidateQueries({ queryKey: key });
      },
    };
  }, [qc]);
}

/**
 * Opening a row (click, Cmd/Ctrl-click, middle-click, Enter): the row turns read and the count drops at once, the
 * request is fired without being awaited, and a failure puts both back (UI design §3).
 */
export function useOpenItem() {
  const cache = useInboxCache();
  return useCallback(
    (item: InboxItem) => {
      if (item.read) return;
      const ids = new Set([item.id]);
      // A `hidden` row (Show read) was never in the badge.
      const delta = item.hidden ? 0 : 1;
      const counted = item.hidden ? undefined : [item];
      cache.setRead(ids, true, -delta, counted);
      postRead(item.id).catch(() => cache.setRead(ids, false, delta, counted));
    },
    [cache],
  );
}

/** Resume a loop-guard hold (I8 §6.6): the 200's `sentOn` with the moment it answered (the pane shows
 *  "Resumed by you · {at}" before the refetch brings `resumedAt`). The inbox and the item's own query refetch
 *  after any outcome: a 409 means someone else resumed first, and its refetch brings who. */
export function useResumeHold(holdId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async () => {
      const r = await apiFetch(`/api/loop-holds/${encodeURIComponent(holdId)}/resume`, {
        method: "POST",
        body: {},
        schema: resumeLoopHoldResponseSchema,
      });
      return { sentOn: r.sentOn, at: new Date().toISOString() };
    },
    onSettled: () => qc.invalidateQueries({ queryKey: inboxQueryKey }),
  });
}

/** Notices whose action lives only in the Inbox: their row links to `/inbox?item=<id>` at every width, and below
 *  1024px the pane opens full-width. */
export const FULL_WIDTH_NOTICES: readonly string[] = [
  "loop_held",
  "handoff_requested",
  "form_requested",
];
/**
 * B4 Q132: where an item opens. A deleted session's link opens its parent's Chat instead, or nothing (null) when
 * the item has no `parentRef`: never the session's own page, which is gone. Every other link is the item's own.
 */
export function targetOf(item: InboxItem): InboxItem["link"] | null {
  if (!item.deleted || item.link.kind !== "session") return item.link;
  return item.parentRef ? { kind: "session", agentRef: item.parentRef } : null;
}

export const isFullWidthNotice = (item: InboxItem): boolean =>
  item.notice !== undefined && FULL_WIDTH_NOTICES.includes(item.notice);

/** The selected row from the loaded pages; re-renders only when that row changes. */
export function useLoadedItem(
  id: string | undefined,
  view: InboxView = "live",
): InboxItem | undefined {
  return useInfiniteQuery({
    ...inboxListOptions(view),
    select: useCallback(
      (d: { pages: { items: InboxItem[] }[] }) =>
        id === undefined ? undefined : d.pages.flatMap((p) => p.items).find((i) => i.id === id),
      [id],
    ),
  }).data;
}

/**
 * The item to show: the row from the loaded pages; else `GET /api/inbox/:id` (a deep link outside
 * them, or a row a refetch dropped). A row that drops out keeps showing while that fetch runs, so
 * the header never blanks; a 404 is `gone`.
 */
export function usePaneItem(id: string, loaded: InboxItem | undefined) {
  const [kept, setKept] = useState(loaded);
  if (loaded && loaded !== kept) setKept(loaded);
  const fetched = useQuery({ ...inboxItemOptions(id), enabled: !loaded });
  const gone = !loaded && fetched.error instanceof ApiError && fetched.error.status === 404;
  // `kept` is always this id's row: PaneItem is keyed by id.
  const item = loaded ?? (gone ? undefined : (fetched.data ?? kept));
  return { item, gone, failed: !item && !gone && fetched.isError };
}
