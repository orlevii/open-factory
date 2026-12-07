import type { Me } from "@open-factory/shared";
import { type QueryClient, useQuery } from "@tanstack/react-query";
import type { UseNavigateResult } from "@tanstack/react-router";
import { type Session, sessionQueryOptions } from "@/lib/session";

/** The Agents tree's first row, the Inbox line and the palette entry while the human has no Chief of Staff (design §6). */
export const MEET_CHIEF = "Meet your Chief of Staff";
/** The palette's entry, the shortcuts sheet's row and the star's accessible label once it exists. */
export const CHIEF_LABEL = "Chief of Staff";

export type ChiefOfStaff = NonNullable<Me["chiefOfStaff"]>;

const selectChief = (s: Session | null) => s?.user.chiefOfStaff;

/** The signed-in human's own Chief of Staff from `/api/me`: undefined while the session is unknown, null before it
 *  exists (skipped, or not met yet). A rename refetches `/api/me` through `principal_updated`. */
export function useChiefOfStaff(): ChiefOfStaff | null | undefined {
  return useQuery({ ...sessionQueryOptions, select: selectChief }).data;
}

/** The same, read once from the cache (a shortcut's press). */
export const chiefOfStaffOf = (qc: QueryClient): ChiefOfStaff | null | undefined =>
  selectChief(qc.getQueryData(sessionQueryOptions.queryKey) ?? null);

/** Its chat, or onboarding's step 2 when there is none: where `g c` and the palette go. */
export function goToChief(
  navigate: UseNavigateResult<string>,
  chief: ChiefOfStaff | null | undefined,
): Promise<void> {
  return chief
    ? navigate({ to: "/agents/$ref/chat", params: { ref: chief.ref } })
    : navigate({ to: "/onboarding", search: { step: 2 } });
}
