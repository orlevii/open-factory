import { ApiError, type Me, meSchema } from "@brownie/shared";
import { type QueryClient, queryOptions, useQuery } from "@tanstack/react-query";
import { apiFetch } from "@/lib/api-fetch";
import { reportSessionCheck, sessionCheckReady } from "@/lib/embedded";

/** The signed-in user, as `GET /api/me` answers (handle and ref come from the user's principal). */
export type Session = { user: Me };

async function checkSession(): Promise<Session | null> {
  // Only a 401 means "signed out". A 5xx or network error must not sign the user out of the UI;
  // throwing keeps the cached session and lets callers retry.
  try {
    return { user: await apiFetch("/api/me", { schema: meSchema }) };
  } catch (e) {
    if (e instanceof ApiError) {
      if (e.status === 401) return null;
      throw new Error(`Session check failed: ${e.status} ${e.message}`);
    }
    throw e;
  }
}

export const sessionQueryOptions = queryOptions({
  queryKey: ["session"],
  queryFn: async (): Promise<Session | null> => {
    // A framed candidate's first check waits for the shell's token (spec §7.1); the outcome is told to the shell.
    await sessionCheckReady();
    const session = await checkSession();
    reportSessionCheck(session !== null);
    return session;
  },
  staleTime: 60_000,
});

/**
 * The signed-in guard's first check retries a failed one (5xx, network) with the query's own backoff
 * (1s, 2s, 4s, 8s) under the pending mark, so a page loaded while the server restarts waits for it
 * instead of landing on the error state. Only when it is still down after that does the error show.
 */
export const SESSION_GUARD_RETRIES = 4;

/** Call after sign-in, sign-up and sign-out, before navigating, so the route guard never sees a stale session. */
export async function refreshSession(qc: QueryClient) {
  await qc.invalidateQueries({ queryKey: ["session"] });
  return qc.fetchQuery(sessionQueryOptions);
}

/**
 * Whether the viewer is a person: `/api/me` answers only a signed-in user (agents act through the org tools and hold
 * no session here). Humans-only affordances (the inline "New secret", spec §13.0) read this; while the session is
 * unknown they stay hidden.
 */
export function useViewerIsHuman(): boolean {
  return useQuery(sessionQueryOptions).data?.user !== undefined;
}

const toSelfRef = (s: Session | null) => s?.user.ref;
/** The signed-in person's ref, to tell "you" from someone else. */
export const useSelfRef = (): string | undefined =>
  useQuery({ ...sessionQueryOptions, select: toSelfRef }).data;
