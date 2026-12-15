import { type AgentSummary, type SessionEndedHow, sessionSlug } from "@brownie/shared";

/**
 * Sessions UI copy (design §9), word for word. Every string is confirmed by the CPO (2026-12-10); a later rename comes
 * through the tech lead and changes here only.
 */

/** A deleted session (Q117): its stored name, marked. Drawn muted, with no "@" and no link. */
export const deletedName = (name: string) => `${name} (deleted)`;

/** The glyph's label (design §9: "Session of Factory CPO"); the tooltip names the handle ("Session of @of-cpo"). */
export const sessionOf = (parentName: string) => `Session of ${parentName}`;
export const sessionTooltip = (parentHandle: string) => `Session of @${parentHandle}`;
/** A row's screen-reader tail: ", session of Factory CPO" (said once; the glyph itself is hidden). */
export const sessionOfSr = (parentName: string) => `, session of ${parentName}`;
/** The brief's first line in curly quotes, as the server cut it (it adds its own "…"; the web never does). */
export const quotedBrief = (firstLine: string) => `“${firstLine}”`;

/** The New session button, its menu item and the End button (the reason is design §9 verbatim). */
export const SESSION_LABEL = "New session";
export const NEW_SESSION_ITEM = "New session…";
/** The ⋯ menu's item for the parent's Sessions page (a session's item goes to its main's page). */
export const SESSIONS_ITEM = "Sessions";
/** The header button says "End" (the page is the session); the menus say "End session" (design §9). */
export const END_LABEL = "End";
export const END_SESSION_LABEL = "End session";
/** The reason a disabled session control gives while the harness can't start sessions (CPO ruling 3: no per-harness copy). */
export const UNAVAILABLE_REASON = "New sessions aren't available for this agent yet.";

/** The New session sheet (design §4.2, §9). */
export const NEW_SESSION = {
  title: "New session",
  start: {
    legend: "Start",
    main: "From main",
    empty: "Empty",
    /** The note under the control follows the choice. */
    mainNote: (handle: string) => `Starts with everything @${handle} knows so far.`,
    emptyNote: "A fresh conversation. Same workspace and settings.",
    /** Shown on the From main segment only; Empty stays selectable and starts a session. */
    mainDisabled: (handle: string) =>
      `@${handle} can start sessions from main once it finishes a turn.`,
  },
  message: {
    label: "First message",
    optional: "Optional",
    placeholder: "What should this session work on?",
    withText: "It starts working as soon as you start it.",
    empty: "Leave it empty to write it in the session.",
  },
  name: {
    label: "Name",
    optional: "Optional",
    placeholder: "pricing",
  },
  handleShortCode: "ends in a short code.",
  submit: "Start session",
  pending: "Starting…",
  forkFailed: "Couldn't start from main.",
  startEmptyInstead: "Start empty instead",
  failed: "Couldn't start the session. Try again.",
} as const;

export const NAME_MAX = 24;
/** The counter shows this many characters before the limit. */
export const COUNTER_FROM = 6;

/** The handle the sheet shows before the server adds the id: `<agent>-<slug>-…`, or `<agent>-…` when the name gives no slug. */
export const sessionHandlePreview = (agentHandle: string, name: string): string => {
  const s = sessionSlug(name);
  return s ? `${agentHandle}-${s}-…` : `${agentHandle}-…`;
};

export const nameTooLong = (limit: number, agentHandle: string) =>
  limit < NAME_MAX
    ? `Use ${limit} characters or fewer with @${agentHandle}-…-k7x2m`
    : `Use ${NAME_MAX} characters or fewer.`;
/** Where the Name field would be when the agent's handle leaves no room for a name. */
export const noRoomForName = (agentHandle: string) =>
  `No room for a name after @${agentHandle}. It ends in a short code.`;

/** The session page's lead row and brief (design §4.1, §9). */
export const LEAD_ROW = {
  sessionOf: "Session of",
  show: "Show first message",
  hide: "Hide first message",
  jump: "Jump to first message",
  loadFailed: "Couldn't load the brief.",
  tryAgain: "Try again.",
} as const;

/** "Started by Or · 10 Dec, 14:02" for a person; "Started by @of-cpo" for an agent (design §9). */
export const startedByHuman = (name: string, when: string) => `Started by ${name} · ${when}`;
export const startedByAgent = (handle: string) => `Started by @${handle}`;

/** How a session started, the meta's last part: "Started by Or · 10 Dec, 14:02 · From main". */
export const startedFrom = { main: "From main", empty: "Empty" } as const;

/** Agent details and the config route on a session (design §4.2, §9). */
export const SESSION_DETAILS = {
  orgLabel: "Session of",
  idle: "Ends after 24 hours idle",
  shared: (parentHandle: string) => `Shared with @${parentHandle}.`,
  /** An ex-main's line in place of "Started by …" (M5); `day` is "14 Dec". */
  wasMainUntil: (parentHandle: string, day: string) => `Was @${parentHandle}'s main until ${day}.`,
} as const;
export const SESSION_CONFIG = {
  heading: (parentHandle: string) => `A session uses @${parentHandle}'s settings`,
  link: (parentHandle: string) => `Configure @${parentHandle}`,
} as const;

/** The End and Archive-parent confirms (design §5.3; Q6 copy). `n` is a count the caller has already made. */
const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
export const MAX_CHIPS = 5;
export const endConfirm = {
  title: (name: string) => `End ${name}?`,
  workingLead: (n: number) =>
    n === 1 ? "An agent it started is still working:" : `${n} agents it started are still working:`,
  workingTail: (n: number) =>
    n === 1
      ? "Ending the session ends it too, and its work is lost."
      : "Ending the session ends them too, and their work is lost.",
  action: (n: number) => `End session and ${plural(n, "agent", "agents")}`,
} as const;
export const archiveParentConfirm = {
  title: (name: string) => `Archive ${name}?`,
  /** One session reads "Its live session <chip> ends too."; more read "Its N live sessions end too: <chips>." */
  sessionsLead: (n: number) => (n === 1 ? "Its live session" : `Its ${n} live sessions end too:`),
  sessionsTail: (n: number) => (n === 1 ? " ends too." : "."),
  /**
   * Who started the workers is their sessions (D13): "it" when every working agent belongs to one session (one agent
   * always does), "they" when they belong to several. `owners` is that count of sessions (`workerSessions`).
   */
  workingLead: (n: number, owners: number) =>
    n === 1
      ? "An agent it started is still working:"
      : `${n} agents ${owners === 1 ? "it" : "they"} started are still working:`,
  workingTail: (n: number) => (n === 1 ? "Its work is lost." : "Their work is lost."),
  action: (name: string, n: number) => `Archive ${name} and ${plural(n, "session", "sessions")}`,
} as const;
export const chipsMore = (n: number) => `and ${n} more`;

/**
 * How many of `sessions` started the `working` agents (D13): each worker's owning session is found by following its
 * `reportsTo` handles up from the worker (a worker a worker spawned belongs to the same session). When any worker's
 * session can't be found, the count of sessions stands in.
 */
export function workerSessions(
  working: readonly string[],
  sessions: readonly string[],
  reportsTo: (handle: string) => string | undefined,
): number {
  const listed = new Set(sessions);
  const owners = new Set<string>();
  for (const w of working) {
    let at = reportsTo(w);
    // A chain is a few hops; the cap only guards against a cycle in a stale cache.
    for (let hops = 0; at !== undefined && !listed.has(at) && hops < 16; hops++) at = reportsTo(at);
    if (at === undefined || !listed.has(at)) return sessions.length;
    owners.add(at);
  }
  return owners.size;
}
export const endedToast = (name: string) => `Ended ${name}`;

/** The ended session's notice (design §5.4, M5). `endedHow` is the server's reason; the date is "3 Dec, 14:02". */
export const ENDED_NOTICE = {
  /** The fact alone (Agent details' Session block); the notice ends it with a period. */
  line: (when: string, how: string) => (how ? `Ended ${when} · ${how}` : `Ended ${when}`),
  ended: (when: string, how: string) => `${ENDED_NOTICE.line(when, how)}.`,
  how: {
    handed_back: () => "handed back",
    // "ended by a person" when the server names nobody (CPO, 2026-12-10).
    human: (name: string | undefined) => (name ? `ended by ${name}` : "ended by a person"),
    parent: (parent: string) => `ended by @${parent}`,
    idle: () => "ended after 24 hours idle",
    with_parent: (parent: string) => `ended with @${parent}`,
  },
  goesToParent: (parent: string) => `Messages sent to it go to @${parent}.`,
  notDelivered: (parent: string) =>
    `Messages sent to it aren't delivered while @${parent} is archived.`,
  restoreFirst: (parent: string) => `Restore @${parent} first.`,
  /** An ex-main's own sentences (Start over, or a failed restore, ended it): a Chief of Staff's has no Restore. */
  exMain: (parent: string, when: string) =>
    `This was @${parent}'s main conversation until ${when}, when it couldn't be resumed.`,
  exMainRestore: "Restore it to continue it as a session.",
} as const;

/** Start over (design §6): the recovery button, its tooltip and toast, and the timeline row. `chief`: a Chief of Staff's variants (CPO). */
export const START_OVER = {
  label: "Start over",
  pending: "Starting…",
  open: "Open",
  openIt: "Open it",
  tooltip: (handle: string, chief: boolean) =>
    chief
      ? `Starts a new conversation for @${handle}.`
      : `Starts a new conversation for @${handle}. It won't remember the old one, which stays under Sessions.`,
  toast: (chief: boolean) =>
    chief
      ? "Started over. The old conversation is kept."
      : "Started over. The old conversation is under Sessions.",
  /** With the refusal's own sentence after a colon; without one, "Try again." after a full stop, as "Couldn't restore. Try
   *  again." (CPO). */
  failed: (handle: string, why?: string) =>
    why ? `Couldn't start over @${handle}: ${why}` : `Couldn't start over @${handle}. Try again.`,
  waits: "Messages wait until you start over.",
  /**
   * The timeline row's tail after "Started over by <who>." `kind` is the agent's: a Chief of Staff's conversation is kept
   * (CPO), any other's is under Sessions, and while the kind is unknown the row stays neutral, with no tail.
   */
  row: (kind: "chief" | "other" | undefined) =>
    kind === "chief"
      ? "The earlier conversation is kept."
      : kind === "other"
        ? "The earlier conversation is under Sessions."
        : "",
} as const;
/** How an ended session ended, in the notice's words ("handed back"); `parent` is the parent's handle. */
export function endedHow(b: Pick<SessionInfo, "endedHow" | "endedByName">, parent: string): string {
  switch (b.endedHow) {
    case "handed_back":
      return ENDED_NOTICE.how.handed_back();
    case "human":
      return ENDED_NOTICE.how.human(b.endedByName);
    case "parent":
      return ENDED_NOTICE.how.parent(parent);
    case "with_parent":
      return ENDED_NOTICE.how.with_parent(parent);
    default:
      return ENDED_NOTICE.how.idle();
  }
}
type SessionInfo = NonNullable<AgentSummary["session"]>;

/** Pending text of the notice's Restore, for an agent (a session too): "Restoring @of-cpo-pricing…". */
export const restoringText = (handle: string) => `Restoring @${handle}…`;

/** Delete (design §5.5): the confirm and its toast. */
export const DELETE_SESSION = {
  title: (name: string) => `Delete ${name}?`,
  body: (parent: string) =>
    `Its conversation is deleted for good. @${parent} and the shared workspace aren't affected.`,
  action: "Delete session",
  pending: "Deleting…",
  item: "Delete session…",
  toast: (name: string) => `Deleted ${name}`,
} as const;

/** The Session timeline's line for a wake by Restore. */
export const RESTORED_WAKE = "Restored";

/** A parent's Sessions section (design §6; every string confirmed by the CPO). */
export const SESSIONS_SECTION = {
  title: (liveCount: number) => (liveCount > 0 ? `Sessions · ${liveCount}` : "Sessions"),
  noMessage: (parentHandle: string) => `No message to @${parentHandle} yet.`,
  loadFailed: "Couldn't load sessions.",
  retry: "Try again.",
  noLive: "No live sessions.",
  /** The link to the Sessions page; N counts live and ended, main excluded. The arrow is drawn after it. */
  all: (n: number) => `All sessions · ${n}`,
  restore: "Restore",
  restoring: "Restoring…",
  restoreFailed: "Couldn't restore. Try again.",
  /** "Ended 3 Dec · handed back" (design §9); `how` is `shortHow`. */
  ended: (day: string, how: string) => (how ? `Ended ${day} · ${how}` : `Ended ${day}`),
} as const;

/** How an archived row says it ended, short (design §9): "handed back", "ended by Or", "ended with @of-cpo". */
export function shortHow(
  row: { endedHow?: SessionEndedHow | "was_main"; endedByName?: string },
  parentHandle: string,
): string {
  switch (row.endedHow) {
    case "handed_back":
      return "handed back";
    case "human":
      return ENDED_NOTICE.how.human(row.endedByName);
    case "parent":
      return ENDED_NOTICE.how.parent(parentHandle);
    case "with_parent":
      return ENDED_NOTICE.how.with_parent(parentHandle);
    case "idle":
      return ENDED_NOTICE.how.idle();
    default:
      // The server said nothing of how: no claim, the row says only the day.
      return "";
  }
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
/** "3 Dec": the day an archived row ended. */
export function shortDay(iso: string): string {
  const at = new Date(iso);
  return `${at.getDate()} ${MONTHS[at.getMonth()]}`;
}

/** A row's time at the right, short and muted: "now", "2m", "1h", then the day ("9 Dec", with the year when it differs). */
export function shortAgo(iso: string, now: number = Date.now()): string {
  const at = new Date(iso);
  const s = Math.max(0, Math.round((now - at.getTime()) / 1000));
  if (s < 45) return "now";
  if (s < 3_600) return `${Math.max(1, Math.round(s / 60))}m`;
  if (s < 86_400) return `${Math.round(s / 3_600)}h`;
  const day = `${at.getDate()} ${MONTHS[at.getMonth()]}`;
  return at.getFullYear() === new Date(now).getFullYear() ? day : `${day}, ${at.getFullYear()}`;
}

/** The Sessions page (design §2, §9; every string confirmed by the CPO). */
export const SESSIONS_PAGE = {
  title: "Sessions",
  search: "Search sessions",
  segments: "Show",
  live: "Live",
  ended: "Ended",
  main: "Main",
  mainLine: (parentHandle: string) => `Messages to @${parentHandle} go here.`,
  noFirstMessage: "No first message yet.",
  noOthers: "No other sessions yet. Start one to work on a topic alongside main.",
  noEnded: "No ended sessions.",
  noMatch: (q: string) => `No sessions match “${q}”.`,
  noLiveMatch: (q: string) => `No live sessions match “${q}”.`,
  otherDo: (n: number) => (n === 1 ? "1 ended does." : `${n} ended do.`),
  noEndedMatch: (q: string) => `No ended sessions match “${q}”.`,
  otherLiveDo: (n: number) => (n === 1 ? "1 live does." : `${n} live do.`),
  showEnded: "Show ended",
  showLive: "Show live",
  showMore: "Show 50 more",
  loadFailed: "Couldn't load sessions",
  retry: "Retry",
  /** An ex-main restore that ended again, and one the request refused (design §2.4, M4). */
  noResume: "Couldn't resume this conversation.",
  noResumeRetry: "Couldn't resume this conversation. Try again.",
  restoreFailed: SESSIONS_SECTION.restoreFailed,
  wasMain: (when: string) => `Was main until ${when}`,
  couldntBeResumed: "couldn't be resumed",
  afterIdle: "after 24 hours idle",
  archivedMain: "Archived",
  endedWord: "Ended",
} as const;
