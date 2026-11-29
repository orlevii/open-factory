import type { AgentRuntimeSpec, Mount } from "@open-factory/harness";
import { isFactoryEnvName } from "@open-factory/shared";
import type { AgentRunConfig } from "./config-resolver.ts";

/** Copied from the server env when set. Everything else is withheld from agents (fail closed). */
export const ENV_ALLOWLIST = [
  "PATH",
  "HOME",
  "USER",
  "SHELL",
  "LANG",
  "LC_ALL",
  "LC_CTYPE",
  "TERM",
  "TMPDIR",
] as const;

/** The complete child env: the allowlist, plus what the factory sets for this agent. */
export function buildAgentEnv(
  serverEnv: NodeJS.ProcessEnv,
  extra: {
    configDir: string;
    /** Its handle at this start (the git author name) and its ref (the git email). */
    handle: string;
    ref: string;
    credential: { kind: "oauth_token" | "api_key"; value: string };
    secrets: Record<string, string>;
    /** The agent.yaml `env:` (effective config): set first, so neither a secret nor the factory's own can be overridden. */
    env: Record<string, string>;
    agentUrl?: string;
    agentToken: string;
  },
  runtime: "local" | "docker",
): Record<string, string> {
  // The yaml env, then secrets, go in first so nothing a user names can override what the factory sets below.
  const env: Record<string, string> = { ...extra.env, ...extra.secrets };
  // A container gets none of the host's env: the image supplies its own PATH and HOME.
  for (const k of ENV_ALLOWLIST) {
    const v = runtime === "local" ? serverEnv[k] : undefined;
    if (v) env[k] = v;
    else delete env[k];
  }
  env.CLAUDE_CONFIG_DIR = extra.configDir;
  // Claude Code never updates itself inside an agent; the image's pinned version is the one that runs.
  delete env.DISABLE_UPDATES;
  env.DISABLE_AUTOUPDATER = "1";
  const [credVar, otherVar] =
    extra.credential.kind === "api_key"
      ? ["ANTHROPIC_API_KEY", "CLAUDE_CODE_OAUTH_TOKEN"]
      : ["CLAUDE_CODE_OAUTH_TOKEN", "ANTHROPIC_API_KEY"];
  env[credVar as string] = extra.credential.value;
  delete env[otherVar as string]; // exactly one credential var, whatever a secret is called
  env.GIT_AUTHOR_NAME = env.GIT_COMMITTER_NAME = extra.handle;
  env.GIT_AUTHOR_EMAIL = env.GIT_COMMITTER_EMAIL = `${extra.ref}@open-factory.local`;
  if (runtime === "docker") {
    delete env.OPEN_FACTORY_URL;
    if (extra.agentUrl) env.OPEN_FACTORY_URL = extra.agentUrl;
  }
  // Last, so no secret can override it. Never log it.
  env.OPEN_FACTORY_AGENT_TOKEN = extra.agentToken;
  // The list in shared is what overlays and templates may never set; it must name everything set here.
  for (const k of Object.keys(env))
    if (
      !(k in extra.secrets) &&
      !(k in extra.env) &&
      !(ENV_ALLOWLIST as readonly string[]).includes(k) &&
      !isFactoryEnvName(k)
    )
      throw new Error(`buildAgentEnv set ${k}, which is not in FACTORY_ENV_NAMES.`);
  return env;
}

export function buildRuntimeSpec(i: {
  agentId: string;
  ref: string;
  workdir: string;
  env: Record<string, string>;
  claudeBin: string;
  config: Pick<AgentRunConfig, "runtime" | "model" | "effort" | "permissionMode">;
  mounts: Mount[];
}): AgentRuntimeSpec {
  return {
    agentId: i.agentId,
    ref: i.ref,
    cwd: i.workdir,
    env: i.env,
    claudeBin: i.claudeBin,
    runtime: i.config.runtime,
    ...(i.config.model ? { model: i.config.model } : {}),
    ...(i.config.effort ? { effort: i.config.effort } : {}),
    permissionMode: i.config.permissionMode,
    mounts: i.mounts,
  };
}
