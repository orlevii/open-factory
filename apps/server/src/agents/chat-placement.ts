/**
 * Spec §6.2 (designer N14): where a Chief of Staff's action row sits in its owner's chat. The model acts before it
 * reports, so time order would put the rows above the message that tells of them. The rule, the same live (a
 * `chat_changed` refetch) and on reload, because both read the page through this one function:
 * - a row attaches to the **next** message the Chief of Staff sent the owner in the **same turn**: created at or after
 *   the row, and no later than the turn's end (or now, while the turn runs), and it sits just after that message; a
 *   message stamped at the instant the turn ended and the next one started is the next turn's;
 * - a row with no such message sits at its turn's end, just before the turn's outcome (if it has one);
 * - while the turn runs, such a row sits at the bottom of the chat;
 * - a row with no turn sits at its own time.
 * A row never attaches to a message of a later turn.
 *
 * Instants are the store's ISO strings (`YYYY-MM-DDTHH:MM:SS.ffffffZ`, UTC), which compare as strings.
 */

export type PlaceableAction = { id: string; at: string; turnId: string | null };
/** A message the Chief of Staff sent the owner. */
export type PlaceableMessage = { id: string; at: string };
/** `nextAtEnd`: another turn of the agent started at the instant this one ended, so a message stamped at that instant
 *  is the next turn's. */
export type TurnSpan = {
  id: string;
  startedAt: string;
  endedAt: string | null;
  nextAtEnd?: boolean;
};

export type Placement =
  /** Just after this message. */
  | { kind: "after_message"; messageId: string; at: string }
  /** At the closed turn's end, before its outcome. */
  | { kind: "turn_end"; at: string }
  /** The turn still runs and no message has followed yet: at the bottom. */
  | { kind: "running" }
  /** No turn: at the row's own time. */
  | { kind: "own"; at: string };

/**
 * Where `action` sits. `messages` are the Chief of Staff's messages to the owner, oldest first; only those inside the
 * action's turn are considered, so passing more is harmless.
 */
export function placeAction(
  action: PlaceableAction,
  turn: TurnSpan | undefined,
  messages: readonly PlaceableMessage[],
): Placement {
  if (!action.turnId || !turn || turn.id !== action.turnId) return { kind: "own", at: action.at };
  const next = messages.find(
    (m) =>
      m.at >= action.at &&
      m.at >= turn.startedAt &&
      (turn.endedAt === null || m.at < turn.endedAt || (m.at === turn.endedAt && !turn.nextAtEnd)),
  );
  if (next) return { kind: "after_message", messageId: next.id, at: next.at };
  return turn.endedAt === null ? { kind: "running" } : { kind: "turn_end", at: turn.endedAt };
}

/** A sort key for one chat entry: compared field by field (`compareChatKeys`). */
export type ChatKey = readonly [
  at: string,
  anchor: string,
  rank: number,
  subAt: string,
  subId: string,
];

/** Sorts after every real instant and id: the bottom of the chat, and "after any message at this instant". */
const LAST = "￿";

/** Ranks within one instant and anchor: a message, the rows after it, the rows at a turn's end, the turn's outcome. */
const RANK = { message: 0, attached: 1, turnEnd: 2, outcome: 3 } as const;

export const messageKey = (m: PlaceableMessage): ChatKey => [m.at, m.id, RANK.message, "", ""];
export const outcomeKey = (endedAt: string, turnId: string): ChatKey => [
  endedAt,
  LAST,
  RANK.outcome,
  "",
  turnId,
];
export function actionKey(action: PlaceableAction, p: Placement): ChatKey {
  switch (p.kind) {
    case "after_message":
      return [p.at, p.messageId, RANK.attached, action.at, action.id];
    case "turn_end":
      return [p.at, LAST, RANK.turnEnd, action.at, action.id];
    case "running":
      return [LAST, LAST, RANK.turnEnd, action.at, action.id];
    case "own":
      return [action.at, action.id, RANK.message, "", ""];
  }
}

/**
 * The placement as the chat entry carries it (`placedAt`, `rank`), so the web cache reproduces this order: the instant
 * of what the row sits after (null at the bottom, while its turn runs) and its rank there, the ranks of `actionKey`.
 */
export function placedOf(
  action: PlaceableAction,
  p: Placement,
): { placedAt: string | null; rank: number } {
  switch (p.kind) {
    case "after_message":
      return { placedAt: p.at, rank: RANK.attached };
    case "turn_end":
      return { placedAt: p.at, rank: RANK.turnEnd };
    case "running":
      return { placedAt: null, rank: RANK.turnEnd };
    case "own":
      return { placedAt: action.at, rank: RANK.message };
  }
}

export function compareChatKeys(a: ChatKey, b: ChatKey): number {
  for (let i = 0; i < a.length; i++) {
    const x = a[i] as string | number;
    const y = b[i] as string | number;
    if (x !== y) return x < y ? -1 : 1;
  }
  return 0;
}

/**
 * Whether a placed row belongs to a page (`ChatStore.page`): a page holds the rows that sit next to its messages. A
 * row attached to a message is on that message's page (`pageMessageIds`). Any other row is on the page whose time
 * window `[start, end)` (null = open) holds its instant, the window a turn outcome is paged by; a running turn's rows
 * are on the newest page only (`end` null). Pages partition the thread, so no row is lost or shown twice.
 */
export function onPage(
  p: Placement,
  page: { messageIds: ReadonlySet<string>; start: string | null; end: string | null },
): boolean {
  if (p.kind === "after_message") return page.messageIds.has(p.messageId);
  if (p.kind === "running") return page.end === null;
  return (page.start === null || p.at >= page.start) && (page.end === null || p.at < page.end);
}
