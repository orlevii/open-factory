import type { AgentRuntimeSpec, Mount } from "@brownie/harness";
import { isBrownieEnvName, isReservedEnvName } from "@brownie/shared";
import type { CredentialDelivery } from "../harnesses/types.ts";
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

/** The complete child env: the allowlist, plus what Brownie sets for this agent. */
export function buildAgentEnv(
  serverEnv: NodeJS.ProcessEnv,
  extra: {
    /** The env the harness's `prepareWorkspace` named (Claude Code: its config dir, no self-update). */
    harnessEnv: Record<string, string>;
    /** Its handle at this start (the git author name) and its ref (the git email). */
    handle: string;
    ref: string;
    /** What the adapter turns the credential into: env variables to set and names to unset. */
    credential: CredentialDelivery;
    /** The resolved secret values by env name. Tier-1 names are dropped here too, never passed on. */
    secrets: Record<string, string>;
    /**
     * The agent.yaml `env:` (effective config). Lowest precedence: a secret of the same name wins over it, and what
     * Brownie sets wins over both. Tier-1 names (Brownie-owned, process-critical) are dropped, never passed on.
     */
    env: Record<string, string>;
    /** Where this agent reaches the agent listener: `BROWNIE_URL`, on both runtimes. */
    listenerUrl: string;
    /** Local only: the folder holding the host `bwn` link, put first on the agent's PATH. */
    hostBinDir?: string;
    agentToken: string;
    /** The Browser setting is on (browser spec §6.1): where the agent's `/browser` relay is. */
    browser?: { cdpUrl: string };
  },
  runtime: "local" | "docker",
): Record<string, string> {
  // The resolver already refuses a yaml env or secrets entry with a tier-1 name; dropping them here too keeps a name
  // Brownie owns (BROWNIE_URL on a local start, LD_PRELOAD) from reaching a process if that check is ever bypassed.
  const allowed = (m: Record<string, string>) =>
    Object.fromEntries(Object.entries(m).filter(([k]) => !isReservedEnvName(k)));
  // Env only here: a credential's files were written by its adapter and are mounted (Docker) or linked (local) by
  // the workspace prepare, so they never reach the process env.
  const yamlEnv = allowed(extra.env);
  const secretEnv = allowed(extra.secrets);
  // The yaml env, then secrets, go in first so nothing a user names can override what Brownie sets below.
  const env: Record<string, string> = { ...yamlEnv, ...secretEnv };
  // A container gets none of the host's env: the image supplies its own PATH and HOME.
  for (const k of ENV_ALLOWLIST) {
    const v = runtime === "local" ? serverEnv[k] : undefined;
    if (v) env[k] = v;
    else delete env[k];
  }
  Object.assign(env, extra.harnessEnv);
  for (const k of extra.credential.unset ?? []) delete env[k]; // exactly one credential var, whatever a secret is called
  Object.assign(env, extra.credential.env);
  env.GIT_AUTHOR_NAME = env.GIT_COMMITTER_NAME = extra.handle;
  env.GIT_AUTHOR_EMAIL = env.GIT_COMMITTER_EMAIL = `${extra.ref}@brownie.local`;
  env.BROWNIE_URL = extra.listenerUrl;
  // A container's PATH is the image's, where /opt/brownie/bin/bwn is already first.
  if (runtime === "local" && extra.hostBinDir)
    env.PATH = env.PATH ? `${extra.hostBinDir}:${env.PATH}` : extra.hostBinDir;
  // With the setting off the names are dropped, so an agent's own env never carries them (config issue, §6.1).
  delete env.AGENT_BROWSER_CDP;
  delete env.AGENT_BROWSER_CDP_HEADERS;
  if (extra.browser) {
    env.AGENT_BROWSER_CDP = extra.browser.cdpUrl;
    // The process's MCP token (T2). Never log it.
    env.AGENT_BROWSER_CDP_HEADERS = JSON.stringify({ Authorization: `Bearer ${extra.agentToken}` });
  }
  // Last, so no secret can override it. Never log it.
  env.BROWNIE_AGENT_TOKEN = extra.agentToken;
  // The list in shared is what agent configs and profiles may never set; it must name everything set here.
  for (const k of Object.keys(env))
    if (
      !(k in secretEnv) &&
      !(k in yamlEnv) &&
      !(ENV_ALLOWLIST as readonly string[]).includes(k) &&
      !isBrownieEnvName(k)
    )
      throw new Error(`buildAgentEnv set ${k}, which is not in BROWNIE_ENV_NAMES.`);
  return env;
}

export function buildRuntimeSpec(i: {
  agentId: string;
  ref: string;
  workdir: string;
  env: Record<string, string>;
  bin: string;
  /** The harness's launch options (its id and what only it takes). */
  harness: AgentRuntimeSpec["harness"];
  config: Pick<AgentRunConfig, "runtime" | "model" | "effort">;
  mounts: Mount[];
}): AgentRuntimeSpec {
  return {
    agentId: i.agentId,
    ref: i.ref,
    cwd: i.workdir,
    env: i.env,
    bin: i.bin,
    runtime: i.config.runtime,
    ...(i.config.model ? { model: i.config.model } : {}),
    ...(i.config.effort ? { effort: i.config.effort } : {}),
    harness: i.harness,
    mounts: i.mounts,
  };
}
