import { type ShellDiscovery, shellDiscoverySchema } from "@brownie/shared";
import { type QueryClient, queryOptions, useQuery } from "@tanstack/react-query";
import { apiFetch } from "@/lib/api-fetch";

const DEFAULT_NAME = "Brownie";

/** The public discovery document (the team's name and icon, the allowed app origins, the contract range). A
 *  `settings_changed` frame invalidates it (the app shell does, with the team settings). */
export const teamIdentityQueryOptions = queryOptions({
  queryKey: ["team-identity"],
  staleTime: 60_000,
  queryFn: () => apiFetch("/api/shell", { schema: shellDiscoverySchema }),
});

export interface TeamIdentity {
  name: string;
  iconUrl: string | null;
  isDefault: boolean;
}

const teamOf = (d: ShellDiscovery) => d.team;

/** Until the answer arrives (or when it fails) the identity is the defaults, so no page waits on it. */
export function useTeamIdentity(): TeamIdentity {
  const { data } = useQuery({ ...teamIdentityQueryOptions, select: teamOf });
  const name = data?.name ?? DEFAULT_NAME;
  const iconUrl = data?.iconUrl ?? null;
  return { name, iconUrl, isDefault: name === DEFAULT_NAME && iconUrl === null };
}

const appOriginsOf = (d: ShellDiscovery) => d.apps.origins;

/** The addresses of the Brownie apps this server allows, or `null` until the discovery answers. */
export function useTeamAppOrigins(): string[] | null {
  const { data } = useQuery({ ...teamIdentityQueryOptions, select: appOriginsOf });
  return data ?? null;
}

/** `Inbox · mindmount`. */
export function documentTitleOf(page: string, team: string): string {
  return `${page} · ${team}`;
}

/** Keeps the installed app's name (the `apple-mobile-web-app-title` meta) at the team's name, from load on. */
export function watchTeamIdentityMeta(qc: QueryClient): void {
  const apply = () => {
    const name = qc.getQueryData(teamIdentityQueryOptions.queryKey)?.team.name;
    if (name) {
      document
        .querySelector('meta[name="apple-mobile-web-app-title"]')
        ?.setAttribute("content", name);
    }
  };
  qc.getQueryCache().subscribe(apply);
  void qc.prefetchQuery(teamIdentityQueryOptions);
}
