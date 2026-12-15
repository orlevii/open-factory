import {
  type AgentSummary,
  agentResponseSchema,
  apiFetch,
  type SessionRow,
  sessionInfoSchema,
  sessionListSchema,
} from "@brownie/shared";
import { infiniteQueryOptions, queryOptions } from "@tanstack/react-query";

/**
 * Starts a session (`POST /api/agents/:ref/sessions`): From main or Empty, with an optional first message and name.
 * 409 `no_completed_turn`, 422 `fork_failed` and `name_too_long` arrive as `ApiError`.
 */
export const startSession = (
  sourceRef: string,
  body: { from: "main" | "empty"; firstMessage?: string; name?: string },
): Promise<AgentSummary> =>
  apiFetch(`/api/agents/${encodeURIComponent(sourceRef)}/sessions`, {
    method: "POST",
    body,
    schema: agentResponseSchema,
  }).then((r) => r.agent);

/** `GET /api/agents/:ref/session-info`: who started it, when, from where, and its first message. It never changes. */
export const sessionInfoQueryOptions = (ref: string) =>
  queryOptions({
    queryKey: ["session-info", ref],
    queryFn: () =>
      apiFetch(`/api/agents/${encodeURIComponent(ref)}/session-info`, {
        schema: sessionInfoSchema,
      }),
    staleTime: Number.POSITIVE_INFINITY,
  });

/** A parent's Sessions section: its live and its ended sessions (`GET /api/agents/:ref/sessions`, one page of each). */
export type SessionLists = { live: SessionRow[]; archived: SessionRow[] };
export const sessionsQueryKey = (parentRef: string) => ["sessions", parentRef] as const;
export const sessionsQueryOptions = (parentRef: string) =>
  queryOptions({
    queryKey: sessionsQueryKey(parentRef),
    queryFn: async (): Promise<SessionLists> => {
      const get = (show: "live" | "ended") =>
        apiFetch(`/api/agents/${encodeURIComponent(parentRef)}/sessions?show=${show}`, {
          schema: sessionListSchema,
        });
      const [live, ended] = await Promise.all([get("live"), get("ended")]);
      return { live: live.rows, archived: ended.rows };
    },
  });

/** The Sessions page's page size (design §2.2); the panel asks for five. */
export const SESSION_PAGE = 50;

/**
 * One segment of a parent's sessions, a page at a time (`GET /api/agents/:ref/sessions?show=&q=&limit=&cursor=`). The
 * key sits under `sessionsQueryKey`, so every invalidation of a parent's sessions reaches it. `q` is the person's
 * search as typed (the server trims and matches case-insensitively); an empty one is no search.
 */
export const sessionListQueryOptions = (
  parentRef: string,
  {
    show,
    q,
    limit = SESSION_PAGE,
  }: { show: "live" | "ended"; q?: string | undefined; limit?: number },
) => {
  const query = (q?.trim() ?? "").slice(0, 200);
  return infiniteQueryOptions({
    queryKey: [...sessionsQueryKey(parentRef), "list", show, query, limit] as const,
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam }) => {
      const params = new URLSearchParams({ show, limit: String(limit) });
      if (query) params.set("q", query);
      if (pageParam) params.set("cursor", pageParam);
      return apiFetch(`/api/agents/${encodeURIComponent(parentRef)}/sessions?${params}`, {
        schema: sessionListSchema,
      });
    },
    getNextPageParam: (last) => last.nextCursor ?? undefined,
  });
};
