import { apiFetch, shellDiscoverySchema } from "@brownie/shared";
import { type QueryClient, queryOptions, useQuery } from "@tanstack/react-query";

const DEFAULT_NAME = "Brownie";

/** The team's name and icon from the public discovery document. A `settings_changed` frame invalidates it
 *  (the app shell does, with the team settings). */
export const teamIdentityQueryOptions = queryOptions({
  queryKey: ["team-identity"],
  staleTime: 60_000,
  queryFn: () =>
    apiFetch("/api/shell", { schema: shellDiscoverySchema }).then((d) => ({
      ...d.team,
      /** The app addresses this server allows (Settings → Team shows them read only). */
      appOrigins: d.apps.origins,
    })),
});

export interface TeamIdentity {
  name: string;
  iconUrl: string | null;
  isDefault: boolean;
}

/** Until the answer arrives (or when it fails) the identity is the defaults, so no page waits on it. */
export function useTeamIdentity(): TeamIdentity {
  const { data } = useQuery(teamIdentityQueryOptions);
  const name = data?.name ?? DEFAULT_NAME;
  const iconUrl = data?.iconUrl ?? null;
  return { name, iconUrl, isDefault: name === DEFAULT_NAME && iconUrl === null };
}

/** The addresses of the Brownie apps this server allows, or `null` until the discovery answers. */
export function useTeamAppOrigins(): string[] | null {
  const { data } = useQuery(teamIdentityQueryOptions);
  return data?.appOrigins ?? null;
}

/** `Inbox · mindmount`. */
export function documentTitleOf(page: string, team: string): string {
  return `${page} · ${team}`;
}

/** Keeps the installed app's name (the `apple-mobile-web-app-title` meta) at the team's name, from load on. */
export function watchTeamIdentityMeta(qc: QueryClient): void {
  const apply = () => {
    const name = qc.getQueryData(teamIdentityQueryOptions.queryKey)?.name;
    if (name) {
      document
        .querySelector('meta[name="apple-mobile-web-app-title"]')
        ?.setAttribute("content", name);
    }
  };
  qc.getQueryCache().subscribe(apply);
  void qc.prefetchQuery(teamIdentityQueryOptions);
}
