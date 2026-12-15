import {
  type AgentSummary,
  agentResponseSchema,
  apiFetch,
  sessionInfoSchema,
  sessionListSchema,
} from "@brownie/shared";
import { queryOptions } from "@tanstack/react-query";

/** Starts a session (`POST /api/agents/:ref/sessions`). 409 `no_completed_turn`, 422 `name_too_long` arrive as `ApiError`. */
export const startSession = (
  sourceRef: string,
  body: { brief: string; name?: string },
): Promise<AgentSummary> =>
  apiFetch(`/api/agents/${encodeURIComponent(sourceRef)}/sessions`, {
    method: "POST",
    body,
    schema: agentResponseSchema,
  }).then((r) => r.agent);

/** `GET /api/agents/:ref/session-info`: the brief, who started it, when, and the brief's message. It never changes. */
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
