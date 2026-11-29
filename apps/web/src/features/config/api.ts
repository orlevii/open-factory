import {
  type AgentConfigResponse,
  type AgentDetail,
  agentConfigResponseSchema,
  apiFetch,
  type ConfigureAgentBody,
  type ConfigureAgentResponse,
  configureAgentResponseSchema,
  type PutProfileConfigBody,
  profileConfigResponseSchema,
  putProfileConfigResponseSchema,
} from "@open-factory/shared";
import { mutationOptions, type QueryClient, queryOptions } from "@tanstack/react-query";
import { inboxQueryKey } from "@/features/inbox/api";
import { agentDetailQueryOptions } from "@/features/session/api";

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

/** `PUT /api/agents/:ref/configure` (spec §13.3a): Configure's one save, identity and files together. */
export const configureAgent = (ref: string, body: ConfigureAgentBody) =>
  apiFetch(`/api/agents/${encodeURIComponent(ref)}/configure`, {
    method: "PUT",
    body,
    schema: configureAgentResponseSchema,
  });

export const putProfileConfig = (name: string, body: PutProfileConfigBody) =>
  apiFetch(profilePath(name), { method: "PUT", body, schema: putProfileConfigResponseSchema });

/** The page's Save (spec §8.3, §13.3a): the changed identity fields with their version, and only the changed files,
 *  each with the hash it was read at. The draft writes the response into the cache itself, in the same tick as it
 *  settles (`cacheConfigured`), so no render sees the saved values beside the unsaved draft. */
export const configureAgentMutation = (ref: string) =>
  mutationOptions({
    mutationKey: ["agent-config", ref, "save"],
    mutationFn: (body: ConfigureAgentBody) => configureAgent(ref, body),
  });

/**
 * After a save: what saved replaces the cached GET at once (the files as written; the identity from the saved agent,
 * keeping the version until the refetch brings the new one); `issues`, `effective`, `status` and the version come only
 * from the GET, so the query is invalidated and refetches them. The agent's detail takes the saved agent, and the lists
 * that show its name and colour refetch.
 */
export function cacheConfigured(qc: QueryClient, ref: string, r: ConfigureAgentResponse) {
  const { queryKey } = agentConfigQueryOptions(ref);
  const a = r.agent;
  qc.setQueryData<AgentConfigResponse>(queryKey, (prev) =>
    prev
      ? {
          ...prev,
          files: r.files ?? prev.files,
          identity: r.saved.identity
            ? {
                version: prev.identity.version,
                values: {
                  displayName: a.displayName,
                  handle: a.handle,
                  description: a.description,
                  reportsTo: a.reportsTo,
                  color: a.color,
                  manageOrg: a.manageOrg,
                },
              }
            : prev.identity,
        }
      : prev,
  );
  void qc.invalidateQueries({ queryKey, exact: true });
  qc.setQueryData<AgentDetail>(agentDetailQueryOptions(ref).queryKey, (d) =>
    d ? { ...d, agent: a } : d,
  );
  void qc.invalidateQueries({ queryKey: agentDetailQueryOptions(ref).queryKey, exact: true });
  if (r.saved.identity) {
    void qc.invalidateQueries({ queryKey: ["agents"] });
    // The Inbox chat rows carry the agent's name and colour.
    void qc.invalidateQueries({ queryKey: inboxQueryKey });
  }
}
