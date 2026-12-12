import type { AgentSummary, BranchEndedHow } from "@open-factory/shared";

/**
 * Branches UI copy (design §9), word for word. Every string is confirmed by the CPO (2026-12-10); a later rename comes
 * through the tech lead and changes here only.
 */

/** A deleted branch (Q117): its stored name, marked. Drawn muted, with no "@" and no link. */
export const deletedName = (name: string) => `${name} (deleted)`;

/** The glyph's label (design §9: "Branch of Factory CPO"); the tooltip names the handle ("Branch of @of-cpo"). */
export const branchOf = (parentName: string) => `Branch of ${parentName}`;
export const branchTooltip = (parentHandle: string) => `Branch of @${parentHandle}`;
/** A row's screen-reader tail: ", branch of Factory CPO" (said once; the glyph itself is hidden). */
export const branchOfSr = (parentName: string) => `, branch of ${parentName}`;
/** The brief's first line in curly quotes, as the server cut it (it adds its own "…"; the web never does). */
export const quotedBrief = (briefLine: string) => `“${briefLine}”`;

/** The Branch button, its menu item and the End button (the reason is design §9 verbatim). */
export const BRANCH_LABEL = "Branch";
export const NEW_BRANCH_ITEM = "New branch…";
/** The header button says "End" (the page is the branch); the menus say "End branch" (design §9). */
export const END_LABEL = "End";
export const END_BRANCH_LABEL = "End branch";
export const BRANCHING_UNAVAILABLE = "Branching isn't available for Codex agents yet.";

/** The New branch sheet (design §2.3-2.5, §9). */
export const NEW_BRANCH = {
  title: "New branch",
  brief: {
    label: "Brief",
    placeholder: "What should this branch work on?",
    note: "Its first message. Any length.",
    empty: "Write a brief to start the branch.",
  },
  name: {
    label: "Name",
    optional: "Optional",
    placeholder: "pricing",
    unusable: "Use letters or numbers in the name.",
  },
  handleShortCode: "a short code is added.",
  pending: "Starting…",
  failed: "Couldn't start the branch. Try again.",
  restoreIt: "Restore it",
} as const;

/** "A branch of @of-cpo for one topic…" (design §9), as the parts around the handles: `[before, mid, after]`. */
export const introParts = (sibling: boolean): readonly string[] =>
  sibling
    ? ([
        "A branch of ",
        " for one topic. It starts with everything ",
        " knows and appears next to it under ",
        ".",
      ] as const)
    : ([
        "A branch of ",
        " for one topic. It starts with everything ",
        " knows and shares its workspace and settings.",
      ] as const);

/** The handle a name gives: lowercase, runs of anything but letters and digits become "-", trimmed (the server's rule). */
export const slug = (name: string) =>
  name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");

/** The handle the sheet shows before the server answers: `<parent>-<slug>`, or `<parent>-…` when the name gives none. */
export const branchHandlePreview = (parentHandle: string, name: string): string => {
  const s = slug(name);
  return s ? `${parentHandle}-${s}` : `${parentHandle}-…`;
};

export const NAME_MAX = 24;
/** The longest handle the primary names: past it the label would take more than two lines (DESIGN "Buttons", N7). */
const START_LABEL_MAX = 28;
export const startLabel = (handle: string | undefined): string => {
  const label = handle ? `Start @${handle}` : "";
  return label === "" || label.length > START_LABEL_MAX ? "Start branch" : label;
};

export const nameTooLong = (limit: number, parentHandle: string) =>
  limit <= 0
    ? `No room for a name after @${parentHandle}-. Leave it empty and a short code is added.`
    : limit < NAME_MAX
      ? `Use ${limit} characters or fewer with @${parentHandle}-`
      : `Use ${NAME_MAX} characters or fewer.`;
export const liveConflict = (name: string) =>
  `There's already a branch called ${name}. Pick another name.`;
export const archivedConflict = (name: string) => `There's an archived branch called ${name}.`;
export const handleTaken = (handle: string) => `@${handle} was just taken. Pick another name.`;
export const noCompletedTurn = (sourceHandle: string) =>
  `@${sourceHandle} can branch once it finishes a turn.`;

/** The branch page's lead row and brief (design §4.1, §9). */
export const LEAD_ROW = {
  branchOf: "Branch of",
  show: "Show brief",
  hide: "Hide brief",
  jump: "Jump to first message",
  loadFailed: "Couldn't load the brief.",
  tryAgain: "Try again.",
} as const;

/** "Started by Or · 10 Dec, 14:02" for a person; "Started by @of-cpo" for an agent (design §9). */
export const startedByHuman = (name: string, when: string) => `Started by ${name} · ${when}`;
export const startedByAgent = (handle: string) => `Started by @${handle}`;

/** Agent details and the config route on a branch (design §4.2, §9). */
export const BRANCH_DETAILS = {
  orgLabel: "Branch of",
  idle: "Ends after 24 hours idle",
  shared: (parentHandle: string) => `Shared with @${parentHandle}.`,
} as const;
export const BRANCH_CONFIG = {
  heading: (parentHandle: string) => `A branch uses @${parentHandle}'s settings`,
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
      ? "Ending the branch ends it too, and its work is lost."
      : "Ending the branch ends them too, and their work is lost.",
  action: (n: number) => `End branch and ${plural(n, "agent", "agents")}`,
} as const;
export const archiveParentConfirm = {
  title: (name: string) => `Archive ${name}?`,
  /** One branch reads "Its branch <chip> is archived with it."; more read "Its N branches are archived with it: <chips>." */
  branchesLead: (n: number) => (n === 1 ? "Its branch" : `Its ${n} branches are archived with it:`),
  branchesTail: (n: number) => (n === 1 ? " is archived with it." : "."),
  /**
   * Who started the workers is their branches (D13): "it" when every working agent belongs to one branch (one agent
   * always does), "they" when they belong to several. `owners` is that count of branches (`workerBranches`).
   */
  workingLead: (n: number, owners: number) =>
    n === 1
      ? "An agent it started is still working:"
      : `${n} agents ${owners === 1 ? "it" : "they"} started are still working:`,
  workingTail: (n: number) => (n === 1 ? "Its work is lost." : "Their work is lost."),
  action: (name: string, n: number) => `Archive ${name} and ${plural(n, "branch", "branches")}`,
} as const;
export const chipsMore = (n: number) => `and ${n} more`;

/**
 * How many of `branches` started the `working` agents (D13): each worker's owning branch is found by following its
 * `reportsTo` handles up from the worker (a worker a worker spawned belongs to the same branch). When any worker's
 * branch can't be found, the count of branches stands in.
 */
export function workerBranches(
  working: readonly string[],
  branches: readonly string[],
  reportsTo: (handle: string) => string | undefined,
): number {
  const listed = new Set(branches);
  const owners = new Set<string>();
  for (const w of working) {
    let at = reportsTo(w);
    // A chain is a few hops; the cap only guards against a cycle in a stale cache.
    for (let hops = 0; at !== undefined && !listed.has(at) && hops < 16; hops++) at = reportsTo(at);
    if (at === undefined || !listed.has(at)) return branches.length;
    owners.add(at);
  }
  return owners.size;
}
export const endedToast = (name: string) => `Ended ${name}`;

/** The ended branch's notice (design §5.4, M5). `endedHow` is the server's reason; the date is "3 Dec, 14:02". */
export const ENDED_NOTICE = {
  /** The fact alone (Agent details' Branch block); the notice ends it with a period. */
  line: (when: string, how: string) => `Ended ${when} · ${how}`,
  ended: (when: string, how: string) => `${ENDED_NOTICE.line(when, how)}.`,
  how: {
    handed_back: (parent: string) => `handed back to @${parent}`,
    // "ended by a person" when the server names nobody (CPO, 2026-12-10).
    human: (name: string | undefined) => (name ? `ended by ${name}` : "ended by a person"),
    parent: (parent: string) => `ended by @${parent}`,
    idle: () => "ended after 24 hours idle",
    with_parent: (parent: string) => `archived with @${parent}`,
  },
  goesToParent: (parent: string) => `Messages sent to it go to @${parent}.`,
  notDelivered: (parent: string) =>
    `Messages sent to it aren't delivered while @${parent} is archived.`,
  restoreFirst: (parent: string) => `Restore @${parent} first.`,
} as const;
/** How an ended branch ended, in the notice's words ("handed back to @of-cpo"); `parent` is the parent's handle. */
export function endedHow(b: Pick<BranchInfo, "endedHow" | "endedByName">, parent: string): string {
  switch (b.endedHow) {
    case "handed_back":
      return ENDED_NOTICE.how.handed_back(parent);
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
type BranchInfo = NonNullable<AgentSummary["branch"]>;

/** Pending text of the notice's Restore, for an agent (a branch too): "Restoring @of-cpo-pricing…". */
export const restoringText = (handle: string) => `Restoring @${handle}…`;

/** Delete (design §5.5): the confirm and its toast. */
export const DELETE_BRANCH = {
  title: (name: string) => `Delete ${name}?`,
  body: (parent: string) =>
    `Its conversation is deleted for good. @${parent} and the shared workspace aren't affected.`,
  action: "Delete branch",
  pending: "Deleting…",
  item: "Delete branch…",
  toast: (name: string) => `Deleted ${name}`,
} as const;

/** The Session timeline's line for a wake by Restore. */
export const RESTORED_WAKE = "Restored";

/** A parent's Branches section (design §6; every string confirmed by the CPO). */
export const BRANCHES_SECTION = {
  title: (liveCount: number) => (liveCount > 0 ? `Branches · ${liveCount}` : "Branches"),
  noMessage: (parentHandle: string) => `No message to @${parentHandle} yet.`,
  loadFailed: "Couldn't load branches.",
  retry: "Try again.",
  showMore: (n: number) => `Show ${n} more`,
  archived: (n: number) => `Archived branches · ${n}`,
  restore: "Restore",
  restoring: "Restoring…",
  restoreFailed: "Couldn't restore. Try again.",
  /** "Ended 3 Dec · handed back" (design §9); `how` is `shortHow`. */
  ended: (day: string, how: string) => (how ? `Ended ${day} · ${how}` : `Ended ${day}`),
} as const;

/** How an archived row says it ended, short (design §9): "handed back", "ended by Or", "archived with @of-cpo". */
export function shortHow(
  row: { endedHow?: BranchEndedHow; endedByName?: string },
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

/** A branch's name, or for an unnamed one the handle's last segment ("of-cpo-k7x2m" is "k7x2m"). */
export const branchName = (b: { name: string | null; handle: string }): string =>
  b.name ?? b.handle.slice(b.handle.lastIndexOf("-") + 1);

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
/** "3 Dec": the day an archived row ended. */
export function shortDay(iso: string): string {
  const at = new Date(iso);
  return `${at.getDate()} ${MONTHS[at.getMonth()]}`;
}

/** A row's time at the right, short and muted: "now", "2m", "1h", then the day ("Dec 9", with the year when it differs). */
export function shortAgo(iso: string, now: number = Date.now()): string {
  const at = new Date(iso);
  const s = Math.max(0, Math.round((now - at.getTime()) / 1000));
  if (s < 45) return "now";
  if (s < 3_600) return `${Math.max(1, Math.round(s / 60))}m`;
  if (s < 86_400) return `${Math.round(s / 3_600)}h`;
  const day = `${MONTHS[at.getMonth()]} ${at.getDate()}`;
  return at.getFullYear() === new Date(now).getFullYear() ? day : `${day}, ${at.getFullYear()}`;
}
