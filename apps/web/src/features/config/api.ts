import {
  type AgentConfigResponse,
  agentConfigResponseSchema,
  apiFetch,
  type PutAgentConfigBody,
  type PutAgentConfigResponse,
  type PutProfileConfigBody,
  putAgentConfigResponseSchema,
  putProfileConfigResponseSchema,
  profileConfigResponseSchema,
} from "@open-factory/shared";
import { mutationOptions, type QueryClient, queryOptions } from "@tanstack/react-query";

const agentPath = (ref: string) => `/api/agents/${encodeURIComponent(ref)}/config`;
const profilePath = (name: string) => `/api/profiles/${encodeURIComponent(name)}/config`;

// staleTime 0: a save sends the loaded version back, and a stale cache would answer with a 409.
export const agentConfigQueryOptions = (ref: string) =>
  queryOptions({
    queryKey: ["agent-config", ref],
    queryFn: () => apiFetch(agentPath(ref), { schema: agentConfigResponseSchema }),
    staleTime: 0,
  });

export const profileConfigQueryOptions = (name: string) =>
  queryOptions({
    queryKey: ["profile-config", name],
    queryFn: () => apiFetch(profilePath(name), { schema: profileConfigResponseSchema }),
    staleTime: 0,
  });

export const putAgentConfig = (ref: string, body: PutAgentConfigBody) =>
  apiFetch(agentPath(ref), { method: "PUT", body, schema: putAgentConfigResponseSchema });

export const putProfileConfig = (name: string, body: PutProfileConfigBody) =>
  apiFetch(profilePath(name), { method: "PUT", body, schema: putProfileConfigResponseSchema });

/** The page's Save (spec §8.3): only the changed files, each with the hash it was read at. The draft writes the response
 *  into the cache itself, in the same tick as it settles (`cacheSavedAgentConfig`), so no render sees the saved files
 *  beside the unsaved draft. */
export const saveAgentConfigMutation = (ref: string) =>
  mutationOptions({
    mutationKey: ["agent-config", ref, "save"],
    mutationFn: (body: PutAgentConfigBody) => putAgentConfig(ref, body),
  });

/** After a save: the files as written replace the cached ones at once; `issues`, `effective` and `status` come only
 *  from the GET, so the query is invalidated and refetches them. */
export function cacheSavedAgentConfig(qc: QueryClient, ref: string, r: PutAgentConfigResponse) {
  const { queryKey } = agentConfigQueryOptions(ref);
  qc.setQueryData<AgentConfigResponse>(queryKey, (prev) =>
    prev ? { ...prev, files: r.files } : prev,
  );
  void qc.invalidateQueries({ queryKey, exact: true });
}
