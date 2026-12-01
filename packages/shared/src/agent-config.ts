import { z } from "zod";
import {
  addInLayerEnvIssues,
  CONFIG_LIMITS,
  envMapSchema,
  isRecord,
  strict,
} from "./config-base.ts";
import { hostSkillSchema, nameSchema } from "./names.ts";
import { profileYamlShape } from "./profiles.ts";

/** The files an agent's configuration lives in, under `FACTORY_HOME/agents/<ref>/` (spec §5). */
export const AGENT_CONFIG_FILES = ["agent.yaml", "AGENTS.md", "settings.json", "mcp.json"] as const;
export type AgentConfigFile = (typeof AGENT_CONFIG_FILES)[number];

const list = <T extends z.ZodType>(item: T) => z.array(item).max(CONFIG_LIMITS.listItems);

/**
 * agent.yaml as written (snake_case, strict), transformed into AgentYaml. Not here on purpose: `manage_org`, `description`
 * and `can_spawn` (identity and authority live in the database, ADR 0025).
 */
export const agentYamlSchema = strict({
  runtime: z.enum(["docker", "local"]),
  model: profileYamlShape.model,
  effort: profileYamlShape.effort,
  image: profileYamlShape.image,
  warm_window_minutes: profileYamlShape.warm_window_minutes,
  permission_mode: z.enum(["auto", "bypass"]).default("auto"),
  credential: nameSchema.optional(),
  projects: list(nameSchema).default([]),
  may_spawn: list(nameSchema).default([]),
  skills: list(hostSkillSchema).default([]),
  kits: profileYamlShape.kits.default([]),
  env: envMapSchema.default({}),
  secrets: profileYamlShape.secrets.default({}),
})
  .superRefine(addInLayerEnvIssues)
  .transform((y) => ({
    runtime: y.runtime,
    ...(y.model ? { model: y.model } : {}),
    ...(y.effort ? { effort: y.effort } : {}),
    ...(y.image ? { image: y.image } : {}),
    ...(y.warm_window_minutes !== undefined ? { warmWindowMinutes: y.warm_window_minutes } : {}),
    permissionMode: y.permission_mode,
    ...(y.credential ? { credential: y.credential } : {}),
    projects: y.projects,
    maySpawn: y.may_spawn,
    skills: y.skills,
    kits: y.kits,
    env: y.env,
    secrets: y.secrets,
  }));
export type AgentYaml = z.output<typeof agentYamlSchema>;

/** `settings.json` may not hold `env`: environment lives in agent.yaml / profile.yaml `env:` (spec §7.3). */
export const settingsEnvRefused = (settings: unknown): boolean =>
  isRecord(settings) && Object.hasOwn(settings, "env");

export type RunSettingKey = "model" | "effort" | "image" | "warmWindowMinutes" | "credential";

/**
 * The run-settings chain (spec §7.1): the agent's own key wins, a missing one inherits the factory default. The
 * runtime is always the agent's: it is fixed at creation.
 */
export function resolveRunSettings(
  agent: AgentYaml,
  defaults: {
    model?: string;
    effort?: AgentYaml["effort"];
    image: string;
    warmWindowMinutes: number;
    credential?: string;
  },
): {
  values: {
    model?: string;
    effort?: AgentYaml["effort"];
    image: string;
    warmWindowMinutes: number;
    credential?: string;
    runtime: AgentYaml["runtime"];
  };
  sources: Record<RunSettingKey, "agent" | "factory">;
} {
  const pick = <K extends RunSettingKey>(k: K) => agent[k] ?? defaults[k];
  const src = (k: RunSettingKey) =>
    (agent[k] !== undefined ? "agent" : "factory") as "agent" | "factory";
  const model = pick("model");
  const effort = pick("effort");
  const credential = pick("credential");
  return {
    values: {
      ...(model !== undefined ? { model } : {}),
      ...(effort !== undefined ? { effort } : {}),
      image: pick("image") as string,
      warmWindowMinutes: pick("warmWindowMinutes") as number,
      ...(credential !== undefined ? { credential } : {}),
      runtime: agent.runtime,
    },
    sources: {
      model: src("model"),
      effort: src("effort"),
      image: src("image"),
      warmWindowMinutes: src("warmWindowMinutes"),
      credential: src("credential"),
    },
  };
}
