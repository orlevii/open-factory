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

export const BRANCH_COPY = { branchOf, branchTooltip, branchOfSr, quotedBrief } as const;

/** The Branch button, its menu item and the End button (plan Task 2; the reason is design §9 verbatim). */
export const BRANCH_LABEL = "Branch";
export const NEW_BRANCH_ITEM = "New branch…";
/** The header button says "End" (the page is the branch); the menus say "End branch" (design §9). */
export const END_LABEL = "End";
export const END_BRANCH_LABEL = "End branch";
export const BRANCHING_UNAVAILABLE = "Branching isn't available for Codex agents yet.";
