import type { ChatEntry, ChatPage } from "@brownie/shared";
import type { InfiniteData } from "@tanstack/react-query";

/** The infinite chat query's data: the newest page first, each older one after it; a page's entries
 *  run oldest first (I1 §6.3). */
export type ChatData = InfiniteData<ChatPage, string>;

/** An entry's identity across refetches and optimistic sends (I1 §6.4): a message by its
 *  `clientMessageId` when it has one, else its id; an outcome by the batch it ended (the working
 *  line's key, so the outcome and the working line are one node). */
export function entryKey(e: ChatEntry): string {
  if (e.kind === "action") return `action:${e.id}`;
  if (e.kind === "form_request") return `form:${e.id}`;
  return e.kind === "message" ? (e.clientMessageId ?? e.id) : `turn:${e.key}`;
}

/** An outcome's rank at its instant: after the action rows at its turn's end (`rank` 2). */
const OUTCOME_RANK = 3;

/** Where an entry sits: a message or a form request at its time, an outcome at its turn's end, an action row where the server placed it
 *  (spec §6.2: after its message, which it predates, so never by its own time; at the bottom while its turn runs). */
function placeOf(e: ChatEntry): { at: number; rank: number } {
  if (e.kind === "turn_outcome") return { at: Date.parse(e.endedAt), rank: OUTCOME_RANK };
  if (e.kind === "message" || e.kind === "form_request")
    return { at: Date.parse(e.createdAt), rank: 0 };
  return { at: e.placedAt === null ? Infinity : Date.parse(e.placedAt), rank: e.rank };
}

/** The server's order (`compareChatKeys`): by place, then rank; rows of one place by their own time and id. Other
 *  ties are equal (the sort is stable). */
function compareEntries(a: ChatEntry, b: ChatEntry): number {
  const pa = placeOf(a);
  const pb = placeOf(b);
  if (pa.at !== pb.at) return pa.at < pb.at ? -1 : 1;
  if (pa.rank !== pb.rank) return pa.rank - pb.rank;
  if (a.kind !== "action" || b.kind !== "action") return 0;
  const ta = Date.parse(a.createdAt);
  const tb = Date.parse(b.createdAt);
  if (ta !== tb) return ta - tb;
  return a.id === b.id ? 0 : a.id < b.id ? -1 : 1;
}

function jsonEqual(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a !== "object" || typeof b !== "object" || a === null || b === null) return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  const ka = Object.keys(a);
  if (ka.length !== Object.keys(b).length) return false;
  return ka.every((k) =>
    jsonEqual((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k]),
  );
}

/**
 * Entries the cache holds plus entries just fetched, by key (I1 §6.5): a fetched entry equal to its
 * cached one keeps the cached object (so memoised rows skip), a changed one replaces it, a cached one
 * the fetch lacks stays (a refetch of the newest page never drops older rows), a new or moved one is
 * placed in the server's order (`compareEntries`; stable among equals). Returns `cached` itself when
 * nothing changed.
 */
export function unionEntries(
  cached: readonly ChatEntry[],
  fetched: readonly ChatEntry[],
): readonly ChatEntry[] {
  const byKey = new Map<string, ChatEntry>();
  for (const e of cached) byKey.set(entryKey(e), e);
  let changed = false;
  for (const e of fetched) {
    const k = entryKey(e);
    const had = byKey.get(k);
    if (had && jsonEqual(had, e)) continue;
    byKey.set(k, e);
    changed = true;
  }
  if (!changed && byKey.size === cached.length) return cached;
  const merged = [...byKey.values()];
  // Entries arrive in order; only a late one (a pending row that was delivered, a backfill) needs a place.
  for (let i = 1; i < merged.length; i++) {
    if (compareEntries(merged[i - 1] as ChatEntry, merged[i] as ChatEntry) > 0) {
      merged.sort(compareEntries);
      break;
    }
  }
  return merged;
}

/** Whether a fetched page reaches the cached newest entries (or the start of the thread), so nothing
 *  lies between it and the cache. */
export function meetsCache(page: ChatPage, cached: ChatPage | undefined): boolean {
  if (!cached || page.nextCursor === null) return true;
  const have = new Set(cached.entries.map(entryKey));
  return page.entries.some((e) => have.has(entryKey(e)));
}

const sameWorking = (a: ChatPage["working"], b: ChatPage["working"]) =>
  a === b || (a !== null && b !== null && a.key === b.key && a.since === b.since);

/**
 * Writes freshly fetched newest pages (newest first; more than one when a gap larger than a page
 * opened between the cache and now) through the union. The newest cached page grows to hold them and
 * keeps its `nextCursor`, so Load earlier still continues from the same place. Every object that did
 * not change keeps its identity, the data object included.
 */
export function mergeNewest(prev: ChatData | undefined, fetched: readonly ChatPage[]): ChatData {
  const newest = fetched[0] as ChatPage;
  if (!prev || prev.pages.length === 0) return { pages: [newest], pageParams: [""] };
  const head = prev.pages[0] as ChatPage;
  let entries: readonly ChatEntry[] = head.entries;
  // Oldest fetched page first: each lands between the cache and the newer pages.
  for (let i = fetched.length - 1; i >= 0; i--)
    entries = unionEntries(entries, (fetched[i] as ChatPage).entries);
  const working = sameWorking(head.working, newest.working) ? head.working : newest.working;
  // The newest page's own fact, as `working`: the server says when the starter rows still apply.
  const { starters } = newest;
  if (
    entries === head.entries &&
    working === head.working &&
    head.newerCursor === null &&
    starters === head.starters
  )
    return prev;
  const page: ChatPage = {
    entries: entries as ChatEntry[],
    nextCursor: head.nextCursor,
    newerCursor: null,
    working,
    ...(starters ? { starters } : {}),
  };
  return { pages: [page, ...prev.pages.slice(1)], pageParams: prev.pageParams };
}

/** What the view reads from the pages: every entry once, oldest first, and the newest page's working
 *  line. Entries are the pages' own objects. */
export type ChatThread = {
  entries: ChatEntry[];
  working: ChatPage["working"];
  /** Older entries exist (the oldest page has a cursor). */
  hasEarlier: boolean;
  /** The pages end before the thread's newest entry (an `around` window). */
  windowed: boolean;
  /** The newest page's starter rows (a Chief of Staff's thread holding only its welcome). */
  starters: ChatPage["starters"];
};

export function flattenPages(data: ChatData): ChatThread {
  const pages = data.pages;
  const first = pages[0];
  const last = pages[pages.length - 1];
  let entries: readonly ChatEntry[] = [];
  // Oldest page first. A single page is its own list: no copy, no dedupe.
  if (pages.length === 1) entries = first?.entries ?? [];
  else
    for (let i = pages.length - 1; i >= 0; i--)
      entries = unionEntries(entries, pages[i]?.entries ?? []);
  return {
    entries: entries as ChatEntry[],
    working: first?.working ?? null,
    hasEarlier: last?.nextCursor != null,
    windowed: first?.newerCursor != null,
    starters: first?.starters,
  };
}

export const keysOf = (entries: readonly ChatEntry[]): ReadonlySet<string> =>
  new Set(entries.map(entryKey));

/**
 * The keys that arrived live (I1 §6.4): an agent's message or an action row the cursor didn't hold. Never your own
 * (its optimistic block is the same node), a pending row turning delivered (same key, already held),
 * or an outcome that replaces the working line the view showed (`workingKey`).
 */
export function liveKeys(
  entries: readonly ChatEntry[],
  cursor: ReadonlySet<string>,
  workingKey: string | undefined,
): ReadonlySet<string> {
  const live = new Set<string>();
  for (const e of entries) {
    const k = entryKey(e);
    if (cursor.has(k)) continue;
    if (
      e.kind === "action" ||
      e.kind === "form_request" ||
      (e.kind === "message" ? e.from.kind === "agent" : e.key !== workingKey)
    )
      live.add(k);
  }
  return live;
}

/** Your message as the composer put it in the cache, before the server's row (same `clientMessageId`)
 *  replaced it: its id is the client's own. */
export const isSending = (e: ChatEntry): boolean =>
  e.kind === "message" && e.clientMessageId !== undefined && e.id === e.clientMessageId;

/** The data without one optimistic entry (a send that failed); the data itself when it isn't there,
 *  or the server's row has taken its place. */
export function withoutSending(data: ChatData, key: string): ChatData {
  const head = data.pages[0];
  if (!head?.entries.some((e) => isSending(e) && entryKey(e) === key)) return data;
  const page: ChatPage = {
    ...head,
    entries: head.entries.filter((e) => !(isSending(e) && entryKey(e) === key)),
  };
  return { ...data, pages: [page, ...data.pages.slice(1)] };
}

const refsOf = (e: Extract<ChatEntry, { kind: "message" }>) =>
  e.recipients.map((r) => r.ref).join("\n");

/** Consecutive messages from one sender at most this far apart share a speaker line. */
export const GROUP_WINDOW_MS = 5 * 60_000;

/**
 * Whether `e` continues the speaker line of the entry before it: both messages from the same sender
 * to the same recipients, at most five minutes apart, `e` not urgent (its badge lives on a speaker
 * line). Anything between them (an outcome, a divider, a cancelled message) is the caller's to check.
 */
export function continuesGroup(prev: ChatEntry | undefined, e: ChatEntry): boolean {
  if (prev?.kind !== "message" || e.kind !== "message" || e.urgent) return false;
  if (prev.from.ref !== e.from.ref || prev.from.kind !== e.from.kind) return false;
  if (refsOf(prev) !== refsOf(e)) return false;
  const gap = Date.parse(e.createdAt) - Date.parse(prev.createdAt);
  return gap >= 0 && gap <= GROUP_WINDOW_MS;
}

/** Spec §6.3: more action rows than this in one turn's group show this many and "and N more". */
export const MAX_ACTIONS = 5;

type ActionEntry = Extract<ChatEntry, { kind: "action" }>;
/**
 * An action row's group: a run of consecutive action rows of one turn, keyed by its first row; `at` is the row's
 * index in it. Only plain rows fold: a sensitive or failed row is the trust surface, so it always shows and never
 * counts toward the five. `folded` marks a plain row past the group's first five plain ones, `rest` lists them all,
 * and `last` marks the group's last row (where "and N more" goes).
 */
export type ActionPlace = {
  key: string;
  rows: readonly ActionEntry[];
  at: number;
  folded: boolean;
  last: boolean;
  rest: readonly ActionEntry[];
};

/** A row that may fold into "and N more": neither a sensitive change nor a failure, nor the Started over row that
 *  opens the conversation (which always shows). */
export const isPlainAction = (e: ActionEntry) =>
  !e.failed && e.effect === null && e.change === null && e.verb !== "session_reset";

/** Each action row's group, by its index in `entries`. */
export function actionGroups(entries: readonly ChatEntry[]): ReadonlyMap<number, ActionPlace> {
  const out = new Map<number, ActionPlace>();
  let group: { key: string; rows: ActionEntry[]; at: number[] } | undefined;
  const close = () => {
    if (!group) return;
    const { key, rows, at } = group;
    let plain = 0;
    const folded = rows.map((e) => isPlainAction(e) && ++plain > MAX_ACTIONS);
    const rest = rows.filter((_, j) => folded[j]);
    for (let j = 0; j < rows.length; j++)
      out.set(at[j] as number, {
        key,
        rows,
        at: j,
        folded: folded[j] as boolean,
        last: j === rows.length - 1,
        rest,
      });
    group = undefined;
  };
  for (let i = 0; i < entries.length; i++) {
    const e = entries[i] as ChatEntry;
    if (e.kind !== "action") {
      close();
      continue;
    }
    if (group && group.rows[group.rows.length - 1]?.turnId !== e.turnId) close();
    group ??= { key: entryKey(e), rows: [], at: [] };
    group.rows.push(e);
    group.at.push(i);
  }
  close();
  return out;
}
