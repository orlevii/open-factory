import {
  type AgentSummary,
  agentResponseSchema,
  apiFetch,
  type BranchHandleCheck,
  branchHandleCheckSchema,
} from "@open-factory/shared";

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
