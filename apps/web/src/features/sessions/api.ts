import {
  type AgentSummary,
  agentResponseSchema,
  apiFetch,
  sessionInfoSchema,
  sessionListSchema,
} from "@brownie/shared";
import { queryOptions } from "@tanstack/react-query";

/**
 * Starts a session (`POST /api/agents/:ref/sessions`) from main, with an optional first message. 409 `no_completed_turn`,
 * 422 `fork_failed` and `name_too_long` arrive as `ApiError`.
 */
export const startSession = (
  sourceRef: string,
  body: { firstMessage?: string; name?: string },
): Promise<AgentSummary> =>
  apiFetch(`/api/agents/${encodeURIComponent(sourceRef)}/sessions`, {
    method: "POST",
    body: { from: "main", ...body },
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

/** A parent's Sessions section (`GET /api/agents/:ref/sessions`): live by latest activity, archived newest end first. */
export const sessionsQueryKey = (parentRef: string) => ["sessions", parentRef] as const;
export const sessionsQueryOptions = (parentRef: string) =>
  queryOptions({
    queryKey: sessionsQueryKey(parentRef),
    queryFn: () =>
      apiFetch(`/api/agents/${encodeURIComponent(parentRef)}/sessions`, {
        schema: sessionListSchema,
      }),
  });
