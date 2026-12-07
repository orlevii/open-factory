import { createFileRoute, redirect } from "@tanstack/react-router";
import { ONBOARDING_FALLBACK, safeNext } from "@/features/onboarding/next";
import { OnboardingPage, type OnboardingSearch } from "@/features/onboarding/onboarding-page";
import { SESSION_GUARD_RETRIES, sessionQueryOptions } from "@/lib/session";

/** How old a cached session /onboarding still trusts: its own step changes don't refetch, a visit later does. */
const ONBOARDING_SESSION_STALE_MS = 5_000;

/** Every key is returned, undefined when refused: the router spreads the result over the raw search, so an omitted
 *  key would keep the raw value. */
function validateSearch(raw: Record<string, unknown>): OnboardingSearch {
  return {
    // Step 1 is the bare address (spec §7.2).
    step: raw.step === 2 || raw.step === "2" ? 2 : undefined,
    credential:
      typeof raw.credential === "string" && raw.credential !== "" ? raw.credential : undefined,
    next: safeNext(raw.next),
  };
}

/** Outside the shell, with its own session guard. The shell's gate sends a pending user here; a skipped user may
 *  come back at any time; a done user goes on to `next`. */
export const Route = createFileRoute("/onboarding")({
  validateSearch,
  beforeLoad: async ({ context, location, search }) => {
    // Reached from inside the app too (the Agents tree's Meet row, `g c`, the palette, the Inbox line): a session read more than a
    // few seconds ago is read again, so one met or skipped in another tab doesn't show this tab a stale step.
    const session = await context.queryClient.fetchQuery({
      ...sessionQueryOptions,
      staleTime: ONBOARDING_SESSION_STALE_MS,
      retry: SESSION_GUARD_RETRIES,
    });
    if (!session) throw redirect({ to: "/sign-in" });
    if (session.user.onboarding === "done")
      throw redirect({ href: search.next ?? ONBOARDING_FALLBACK, replace: true });
    // The address keeps only what was accepted: a refused `next` never stays where a later finish could follow it.
    const given = location.search as Record<string, unknown>;
    const kept = search as Record<string, unknown>;
    // Only the keys this route owns, all strings or numbers: an extra object or array key is a new object on every
    // parse, so comparing it by reference would redirect forever.
    if ((["step", "credential", "next"] as const).some((k) => given[k] !== kept[k]))
      throw redirect({ to: "/onboarding", search, replace: true });
  },
  component: Onboarding,
});

function Onboarding() {
  return <OnboardingPage search={Route.useSearch()} />;
}
