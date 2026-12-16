import { isIP } from "node:net";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { type HarnessId, teamZoneDefault, zoneSchema } from "@brownie/shared";
import { z } from "zod";
import { expandHome } from "./host-path.ts";
import { BROWNIE_IMAGE_TAG } from "./version.ts";

export const PLACEHOLDER_SECRET = "change-me-to-a-random-string-of-32-chars-or-more";

export interface Config {
  databaseUrl: string;
  secretKey: string;
  brownieHome: string;
  publicUrl: string;
  publicOrigin: string;
  devWebOrigin: string;
  /** `BROWNIE_CLIENT_ORIGINS`: origins of hosted client apps allowed to call this server cross-origin (spike). */
  clientOrigins: string[];
  port: number;
  host: string;
  logLevel: string;
  isProduction: boolean;
  /** `BROWNIE_HOST_CLAUDE_DIR` resolved: the Claude folder; skills are read from `<dir>/skills` (see `hostSkillsDirOf`). */
  hostClaudeDir: string;
  /** `BROWNIE_GITHUB_URL`: the GitHub base for Library adds; tests and the evidence pass point it at a fixture. */
  githubUrl: string;
  allowLocalRuntime: boolean;
  /**
   * The tag of Brownie's own images in effect: `BROWNIE_IMAGE_TAG` when set, else the build's (`version.ts`). It
   * makes both default images, and `main` turns on the startup refresh of the moving `:main` images.
   */
  imageTag: string;
  defaultImage: string;
  /** The built-in browser's image (BROWNIE_BROWSER_IMAGE). */
  browserImage: string;
  /** Each harness's binary: on the host (`BROWNIE_<ID>_BIN`) and in the image (`BROWNIE_DOCKER_<ID>_BIN`). */
  harnessBins: Record<HarnessId, { host: string; docker: string }>;
  cliBundle: string;
  agentUrl: string;
  agentPort: number;
  /** `BROWNIE_AGENT_HOST`: replaces the default bind list when set. */
  agentHosts: string[] | undefined;
  /** `BROWNIE_TIMEZONE` (S9): the zone agent-created schedules default to, named in the generated CLAUDE.md. */
  teamTimezone: string;
}

/** Shown wherever the gate is off (validator warning, live status, Restart's 409). */
export const LOCAL_RUNTIME_DISABLED = "The local runtime is disabled on this server.";
/** The start failure: the same gate, with the fix. */
export const LOCAL_RUNTIME_START_MESSAGE = `${LOCAL_RUNTIME_DISABLED} Set BROWNIE_ALLOW_LOCAL_RUNTIME=true to run agents unsandboxed.`;

const DEFAULT_CLI_BUNDLE = fileURLToPath(new URL("../../../apps/cli/dist/bwn.js", import.meta.url));

export class ConfigError extends Error {
  constructor(public readonly issues: string[]) {
    super(`Invalid configuration:\n${issues.map((i) => `  - ${i}`).join("\n")}`);
    this.name = "ConfigError";
  }
}

const httpUrl = z.url({ protocol: /^https?$/, message: "must be an http(s) URL" });

const envSchema = z.object({
  DATABASE_URL: z.string({ message: "is required" }).min(1, "is required"),
  BROWNIE_SECRET_KEY: z
    .string({ message: "is required" })
    .min(32, "must be at least 32 characters")
    .refine(
      (v) => v !== PLACEHOLDER_SECRET,
      "is still the .env.example placeholder; generate one with `openssl rand -base64 32`",
    ),
  BROWNIE_HOME: z.string().min(1).default("~/brownie"),
  PUBLIC_URL: httpUrl.optional(),
  DEV_WEB_ORIGIN: httpUrl.default("http://localhost:5173"),
  BROWNIE_CLIENT_ORIGINS: z.string().default(""),
  PORT: z.coerce.number({ message: "must be a port number" }).int().min(1).max(65535).default(3000),
  HOST: z.string().min(1).default("127.0.0.1"),
  LOG_LEVEL: z.enum(["fatal", "error", "warn", "info", "debug", "trace", "silent"]).default("info"),
  NODE_ENV: z.string().optional(),
  BROWNIE_CLAUDE_BIN: z.string().min(1).default("claude"),
  BROWNIE_CODEX_BIN: z.string().min(1).default("codex"),
  BROWNIE_HOST_CLAUDE_DIR: z.string().min(1).default("~/.claude"),
  BROWNIE_GITHUB_URL: z
    .url({ protocol: /^(https?|file)$/, message: "must be an http(s) or file URL" })
    .refine((u) => {
      const { username, password } = new URL(u);
      return !username && !password;
    }, "must not contain a username or password")
    .default("https://github.com"),
  BROWNIE_ALLOW_LOCAL_RUNTIME: z.enum(["true", "false"]).default("false"),
  // A Docker tag: up to 128 word characters, dots and dashes, not starting with a dot or dash.
  BROWNIE_IMAGE_TAG: z
    .string()
    .regex(/^[\w][\w.-]{0,127}$/, "must be a Docker image tag (for example main or 0.0.3)")
    .optional(),
  // Both default to Brownie's own image at the tag in effect (BROWNIE_IMAGE_TAG, else the build's).
  BROWNIE_DEFAULT_IMAGE: z.string().min(1).optional(),
  BROWNIE_BROWSER_IMAGE: z.string().min(1).optional(),
  BROWNIE_DOCKER_CLAUDE_BIN: z.string().min(1).default("claude"),
  BROWNIE_DOCKER_CODEX_BIN: z.string().min(1).default("codex"),
  BROWNIE_CLI_BUNDLE: z.string().min(1).default(DEFAULT_CLI_BUNDLE),
  BROWNIE_AGENT_URL: httpUrl.optional(),
  BROWNIE_AGENT_PORT: z.coerce
    .number({ message: "must be a port number" })
    .int()
    .min(0)
    .max(65535)
    .optional(),
  BROWNIE_AGENT_HOST: z.string().optional(),
  BROWNIE_TIMEZONE: zoneSchema.optional(),
});

/** Where host skills are read from: `<BROWNIE_HOST_CLAUDE_DIR>/skills` (I5 §5.2). */
export function hostSkillsDirOf(c: Pick<Config, "hostClaudeDir">): string {
  return path.join(c.hostClaudeDir, "skills");
}

export function loadConfig(env: NodeJS.ProcessEnv): Config {
  // `PORT=` in .env or the shell means "not set", not "port 0".
  const set = Object.fromEntries(Object.entries(env).filter(([, v]) => v !== ""));
  const parsed = envSchema.safeParse(set);
  if (!parsed.success) {
    throw new ConfigError(parsed.error.issues.map((i) => `${i.path.join(".")} ${i.message}`));
  }
  const e = parsed.data;
  const publicUrl = (e.PUBLIC_URL ?? `http://localhost:${e.PORT}`).replace(/\/$/, "");
  const agentPort = e.BROWNIE_AGENT_PORT ?? e.PORT + 1;
  const issues: string[] = [];
  if (agentPort !== 0 && agentPort === e.PORT) {
    issues.push(
      "BROWNIE_AGENT_PORT must differ from PORT (the agent listener is a separate server); set another port, or 0 for any free one",
    );
  }
  if (agentPort > 65535) {
    issues.push(
      "BROWNIE_AGENT_PORT defaults to PORT + 1, which is above 65535; set BROWNIE_AGENT_PORT",
    );
  }
  const agentHosts = e.BROWNIE_AGENT_HOST?.split(",")
    .map((h) => h.trim())
    .filter(Boolean);
  for (const h of agentHosts ?? []) {
    if (!isIP(h)) {
      issues.push(
        `BROWNIE_AGENT_HOST entry "${h}" must be an IP address (hostnames can't be matched to a source range)`,
      );
    }
  }
  if (issues.length) throw new ConfigError(issues);
  const imageTag = e.BROWNIE_IMAGE_TAG ?? BROWNIE_IMAGE_TAG;
  return {
    databaseUrl: e.DATABASE_URL,
    secretKey: e.BROWNIE_SECRET_KEY,
    brownieHome: path.resolve(expandHome(e.BROWNIE_HOME)),
    publicUrl,
    publicOrigin: new URL(publicUrl).origin,
    devWebOrigin: new URL(e.DEV_WEB_ORIGIN).origin,
    clientOrigins: e.BROWNIE_CLIENT_ORIGINS.split(",")
      .map((o) => o.trim())
      .filter(Boolean)
      .map((o) => new URL(o).origin),
    port: e.PORT,
    host: e.HOST,
    logLevel: e.LOG_LEVEL,
    isProduction: e.NODE_ENV === "production",
    hostClaudeDir: path.resolve(expandHome(e.BROWNIE_HOST_CLAUDE_DIR)),
    githubUrl: e.BROWNIE_GITHUB_URL.replace(/\/$/, ""),
    allowLocalRuntime: e.BROWNIE_ALLOW_LOCAL_RUNTIME === "true",
    imageTag,
    defaultImage: e.BROWNIE_DEFAULT_IMAGE ?? `ghcr.io/usebrownie/brownie/base:${imageTag}`,
    browserImage: e.BROWNIE_BROWSER_IMAGE ?? `ghcr.io/usebrownie/brownie/browser:${imageTag}`,
    harnessBins: {
      claude: { host: e.BROWNIE_CLAUDE_BIN, docker: e.BROWNIE_DOCKER_CLAUDE_BIN },
      codex: { host: e.BROWNIE_CODEX_BIN, docker: e.BROWNIE_DOCKER_CODEX_BIN },
    },
    cliBundle: path.resolve(e.BROWNIE_CLI_BUNDLE),
    agentUrl: (e.BROWNIE_AGENT_URL ?? `http://host.docker.internal:${agentPort}`).replace(
      /\/$/,
      "",
    ),
    agentPort,
    agentHosts: agentHosts?.length ? agentHosts : undefined,
    teamTimezone: e.BROWNIE_TIMEZONE ?? teamZoneDefault(),
  };
}
