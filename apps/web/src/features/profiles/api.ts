import {
  apiFetch,
  type createProfileBodySchema,
  issuesResponseSchema,
  type ProfileDetail,
  type ProfileFile,
  type ProfileIssue,
  profileDetailResponseSchema,
  profilesListSchema,
  putProfileFileResponseSchema,
} from "@open-factory/shared";
import {
  type QueryClient,
  queryOptions,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { type z, z as zod } from "zod";
import { profileConfigQueryOptions } from "@/features/config/api";

const path = (name: string) => `/api/profiles/${encodeURIComponent(name)}`;

export const profilesQueryOptions = queryOptions({
  queryKey: ["profiles"],
  // No WebSocket event invalidates it: refetch on focus and mount.
  staleTime: 0,
  queryFn: () => apiFetch("/api/profiles", { schema: profilesListSchema }),
});

export const profileQueryOptions = (name: string) =>
  queryOptions({
    queryKey: ["profiles", name],
    queryFn: () =>
      apiFetch(path(name), { schema: profileDetailResponseSchema }).then((r) => r.profile),
    // The editor works on a file's bytes; a stale cache would hand it an old baseHash.
    staleTime: 0,
  });

export const createProfile = (body: z.input<typeof createProfileBodySchema>) =>
  apiFetch("/api/profiles", { method: "POST", body, schema: profileDetailResponseSchema }).then(
    (r) => r.profile,
  );

export const writeProfileFile = (
  name: string,
  file: ProfileFile,
  content: string,
  baseHash: string | null,
): Promise<{ hash: string; issues: ProfileIssue[] }> =>
  apiFetch(`${path(name)}/files/${encodeURIComponent(file)}`, {
    method: "PUT",
    body: { content, baseHash },
    schema: putProfileFileResponseSchema,
  });

export const validateProfileFile = (
  name: string,
  file: ProfileFile,
  content: string,
): Promise<ProfileIssue[]> =>
  apiFetch(`${path(name)}/validate`, {
    method: "POST",
    body: { file, content },
    schema: issuesResponseSchema,
  }).then((r) => r.issues);

/** 204 on success. A profile some agent lists in `may_spawn` is a 409 `profile_in_use` (an ApiError whose
 *  `body.agents` names them). */
export const deleteProfile = (name: string) =>
  apiFetch(path(name), { method: "DELETE", schema: zod.undefined() });

export const useProfiles = () => useQuery(profilesQueryOptions);

export const useProfileConfig = (name: string) => useQuery(profileConfigQueryOptions(name));

/** A created profile: its detail is cached and the list refetches. */
function cacheCreated(qc: QueryClient, profile: ProfileDetail) {
  qc.setQueryData(profileQueryOptions(profile.name).queryKey, profile);
  void qc.invalidateQueries({ queryKey: profilesQueryOptions.queryKey, exact: true });
}

export function useCreateProfile() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: createProfile,
    onSuccess: (profile) => cacheCreated(qc, profile),
  });
}

/** Save as profile (spec §8.2): `POST /api/profiles` with `fromAgent`. The server copies the agent's saved files. */
export function useSaveAsProfile() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (b: {
      name: string;
      displayName: string;
      description: string;
      fromAgent: string;
    }) => createProfile(b),
    onSuccess: (profile) => cacheCreated(qc, profile),
  });
}

export function useWriteProfileFile(name: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (v: { file: ProfileFile; content: string; baseHash: string | null }) =>
      writeProfileFile(name, v.file, v.content, v.baseHash),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: profileQueryOptions(name).queryKey, exact: true });
      void qc.invalidateQueries({ queryKey: profileConfigQueryOptions(name).queryKey });
    },
  });
}

/** The list refetches; the deleted profile's own caches stay until the page has left them (`forgetProfile`). */
export function useDeleteProfile() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: deleteProfile,
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: profilesQueryOptions.queryKey, exact: true });
    },
  });
}

/** A deleted profile's detail and config caches. Call after navigating away: removed under a mounted page, its
 *  queries would refetch into 404s and flash the load error. */
export function forgetProfile(qc: QueryClient, name: string) {
  qc.removeQueries({ queryKey: profileQueryOptions(name).queryKey, exact: true });
  qc.removeQueries({ queryKey: profileConfigQueryOptions(name).queryKey });
}

/** The profile page hands the list a one-shot "Deleted x." line through the history entry's
 *  state (so a reload or a shared link doesn't repeat it). */
export const deletedState = (name: string) => ({ deletedProfile: name }) as never;
export const deletedProfileFrom = (state: unknown): string | undefined => {
  const v = (state as { deletedProfile?: unknown } | undefined)?.deletedProfile;
  return typeof v === "string" ? v : undefined;
};
export const clearedState = () => ({}) as never;
