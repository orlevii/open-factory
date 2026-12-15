import {
  type AgentSummary,
  agentResponseSchema,
  apiFetch,
  type SessionRow,
  sessionInfoSchema,
  sessionListSchema,
} from "@brownie/shared";
import { queryOptions } from "@tanstack/react-query";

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
