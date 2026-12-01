import {
  agentResponseSchema,
  apiFetch,
  type CreateAgentBody,
  type PatchAgentBody,
} from "@open-factory/shared";

// The list query lives with the session API (it feeds the shell and the session screens):
export { agentsListQueryOptions } from "@/features/session/api";

const path = (ref: string) => `/api/agents/${encodeURIComponent(ref)}`;
const post = (ref: string, action: string) =>
  apiFetch(`${path(ref)}/${action}`, {
    method: "POST",
    body: {},
    schema: agentResponseSchema,
  }).then((r) => r.agent);

export const createAgent = (body: CreateAgentBody) =>
  apiFetch("/api/agents", { method: "POST", body, schema: agentResponseSchema }).then(
    (r) => r.agent,
  );

export const updateAgent = (ref: string, body: PatchAgentBody) =>
  apiFetch(path(ref), { method: "PATCH", body, schema: agentResponseSchema }).then((r) => r.agent);

export const archiveAgent = (ref: string) => post(ref, "archive");
export const unarchiveAgent = (ref: string) => post(ref, "unarchive");
