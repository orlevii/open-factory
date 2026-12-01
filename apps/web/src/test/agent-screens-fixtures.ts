import type {
  AgentSummary,
  FactorySettingsDto,
  ProfileConfig,
  SecretSummary,
} from "@open-factory/shared";
import { type Handler, json, type MockApi, mockApi } from "@/test/mock-api";
import { agentSummary } from "@/test/session-fixtures";

export { agentSummary };

export const credential = (name = "work", kind: "oauth_token" | "api_key" = "oauth_token") => ({
  name,
  kind,
  lastVerifiedAt: "2026-11-19T08:00:00.000Z",
  lastError: null,
  expiresAt: null,
  rejected: false,
  usedBy: [],
  archivedUsedBy: [],
  rateLimit: null,
});

export const project = (name: string, hostPath = `/src/${name}`) => ({
  name,
  hostPath,
  grantedTo: [],
  archivedGrantedTo: [],
});

export const profileSummary = (name: string, errors = 0) => ({
  name,
  displayName: name,
  description: `The ${name} role.`,
  runtime: "local",
  errors,
  warnings: 0,
  spawnableBy: 0,
  secretEnvNames: [] as string[],
});

export const profileConfig = (over: Partial<ProfileConfig> = {}): ProfileConfig => ({
  displayName: "Team Lead",
  description: "Leads the team",
  runtime: "local",
  permissionMode: "auto",
  skills: [],
  kits: [],
  secrets: {},
  env: {},
  ...over,
});

export const profileDetail = (
  config: ProfileConfig | undefined,
  issues: unknown[] = [],
  name = "lead",
) => ({
  profile: {
    name,
    path: `/h/of/profiles/${name}`,
    config,
    files: [],
    issues,
    spawnableBy: [],
    avatar: { version: null, tooLarge: false },
  },
});

export interface World {
  agents?: AgentSummary[];
  archived?: AgentSummary[];
  credentials?: ReturnType<typeof credential>[];
  profiles?: ReturnType<typeof profileSummary>[];
  details?: Record<string, ReturnType<typeof profileDetail>>;
  projects?: ReturnType<typeof project>[];
  secrets?: SecretSummary[];
  users?: unknown[];
  /** Factory settings over `factorySettings()`: no default credential, local refused. */
  factory?: Partial<FactorySettingsDto>;
  extra?: Record<string, Handler>;
}

export const factorySettings = (o: Partial<FactorySettingsDto> = {}): FactorySettingsDto => ({
  warmWindowMinutes: 60,
  memberUpdateDebounceSeconds: 30,
  loopGuardMessages: 10,
  loopGuardWindowMinutes: 10,
  defaultRuntime: "docker",
  allowLocalRuntime: false,
  defaultImage: "ghcr.io/x/base:latest",
  updatedAt: null,
  updatedBy: null,
  inheritors: { model: [], effort: [], image: [], credential: [] },
  ...o,
});

/** A ready world: one credential, one valid profile `lead`, two projects. */
export function mockWorld(w: World = {}): MockApi {
  const agents = w.agents ?? [];
  const routes: Record<string, Handler> = {
    "GET /api/agents?ended=exclude": () => json({ agents, running: { count: 0 } }),
    "GET /api/agents?ended=only": () => json({ agents: w.archived ?? [], running: { count: 0 } }),
    "GET /api/credentials": () => json({ credentials: w.credentials ?? [credential()] }),
    "GET /api/profiles": () =>
      json({ dir: "/h/of/profiles", profiles: w.profiles ?? [profileSummary("lead")] }),
    "GET /api/projects": () => json({ projects: w.projects ?? [project("app"), project("docs")] }),
    "GET /api/secrets": () => json({ secrets: w.secrets ?? [] }),
    "GET /api/users": () => json({ users: w.users ?? [] }),
    "GET /api/settings/factory": () => json(factorySettings(w.factory)),
    // The principals cache names everyone the lists do.
    "GET /api/principals": () =>
      json({
        principals: [
          ...[...agents, ...(w.archived ?? [])].map((a) => ({
            id: a.ref,
            ref: a.ref,
            kind: "agent" as const,
            handle: a.handle,
            name: a.displayName,
            state: a.archivedAt ? ("archived" as const) : ("live" as const),
            avatar: null,
          })),
          ...(
            (w.users ?? []) as {
              ref: string;
              handle: string;
              name: string;
              disabledAt: string | null;
            }[]
          ).map((u) => ({
            id: u.ref,
            ref: u.ref,
            kind: "human" as const,
            handle: u.handle,
            name: u.name,
            state: u.disabledAt ? ("disabled" as const) : ("live" as const),
            avatar: null,
          })),
        ],
      }),
  };
  const details = w.details ?? { lead: profileDetail(profileConfig()) };
  for (const [name, d] of Object.entries(details))
    routes[`GET /api/profiles/${name}`] = () => json(d);
  for (const a of [...agents, ...(w.archived ?? [])]) {
    routes[`GET /api/agents/${a.ref}`] = () => json({ agent: a, queue: [], lastSeq: 0 });
  }
  return mockApi({ ...routes, ...w.extra });
}
