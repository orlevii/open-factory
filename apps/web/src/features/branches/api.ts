import {
  type AgentSummary,
  agentResponseSchema,
  apiFetch,
  type BranchHandleCheck,
  branchHandleCheckSchema,
  branchInfoSchema,
  branchListSchema,
} from "@open-factory/shared";
import { queryOptions } from "@tanstack/react-query";

/** The blur check (`GET /api/agents/:ref/branches/handle?name=`): the handle, the real name limit, who holds it. */
export const checkBranchHandle = (parentRef: string, name: string): Promise<BranchHandleCheck> =>
  apiFetch(
    `/api/agents/${encodeURIComponent(parentRef)}/branches/handle?${new URLSearchParams({ name })}`,
    { schema: branchHandleCheckSchema },
  );

/** Starts a branch (`POST /api/agents/:ref/branches`). 409 `handle_taken` / `no_completed_turn`, 422 `name_too_long` / `name_unusable` arrive as `ApiError`. */
export const startBranch = (
  sourceRef: string,
  body: { brief: string; name?: string },
): Promise<AgentSummary> =>
  apiFetch(`/api/agents/${encodeURIComponent(sourceRef)}/branches`, {
    method: "POST",
    body,
    schema: agentResponseSchema,
  }).then((r) => r.agent);

/** `GET /api/agents/:ref/branch-info`: the brief, who started it, when, and the brief's message. It never changes. */
export const branchInfoQueryOptions = (ref: string) =>
  queryOptions({
    queryKey: ["branch-info", ref],
    queryFn: () =>
      apiFetch(`/api/agents/${encodeURIComponent(ref)}/branch-info`, { schema: branchInfoSchema }),
    staleTime: Number.POSITIVE_INFINITY,
  });

/** A parent's Branches section (`GET /api/agents/:ref/branches`): live by latest activity, archived newest end first. */
export const branchesQueryKey = (parentRef: string) => ["branches", parentRef] as const;
export const branchesQueryOptions = (parentRef: string) =>
  queryOptions({
    queryKey: branchesQueryKey(parentRef),
    queryFn: () =>
      apiFetch(`/api/agents/${encodeURIComponent(parentRef)}/branches`, {
        schema: branchListSchema,
      }),
  });
