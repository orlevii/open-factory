import type { InboxItem } from "./api";

/** A handoff request's state, in one word: the row's line one and its accessible name. */
export const HANDOFF_STATE_WORD: Record<NonNullable<InboxItem["handoff"]>["state"], string> = {
  open: "Open",
  handed_back: "Handed back",
  replaced: "Replaced",
  ended: "Ended",
  expired: "Expired",
};
