import { isFactoryEnvName } from "@open-factory/shared";
import { expect, test } from "vitest";
import { deliverClaudeCredential } from "../harnesses/claude/credentials.ts";
import { buildAgentEnv, buildRuntimeSpec } from "./runtime-spec.ts";

const cred = (kind: string, value: string) => deliverClaudeCredential({ kind, value });

const serverEnv = {
  PATH: "/usr/bin",
  HOME: "/home/u",
  USER: "u",
  SHELL: "/bin/zsh",
  LANG: "en_US.UTF-8",
  TERM: "xterm",
  TMPDIR: "/tmp",
  DATABASE_URL: "postgres://secret",
  FACTORY_SECRET_KEY: "s".repeat(40),
  ANTHROPIC_API_KEY: "server-own",
  CLAUDE_CODE_OAUTH_TOKEN: "server-own",
  CLAUDE_CONFIG_DIR: "/home/u/.claude",
  SSH_AUTH_SOCK: "/tmp/ssh",
  RANDOM_NEW_VAR: "x",
};

test("env is the allowlist plus config dir, credential, secrets and git identity, nothing else", () => {
  const env = buildAgentEnv(
    serverEnv,
    {
      harnessEnv: { CLAUDE_CONFIG_DIR: "/w/.claude-config", DISABLE_AUTOUPDATER: "1" },
      handle: "lead",
      ref: "p3dh8vcn",
      credential: cred("oauth_token", "agent-token"),
      secrets: { GH_TOKEN: "gh" },
      env: {},
      agentToken: "t",
    },
    "local",
  );
  expect(env).toEqual({
    PATH: "/usr/bin",
    HOME: "/home/u",
    USER: "u",
    SHELL: "/bin/zsh",
    LANG: "en_US.UTF-8",
    TERM: "xterm",
    TMPDIR: "/tmp",
    CLAUDE_CONFIG_DIR: "/w/.claude-config",
    DISABLE_AUTOUPDATER: "1",
    CLAUDE_CODE_OAUTH_TOKEN: "agent-token",
    GH_TOKEN: "gh",
    GIT_AUTHOR_NAME: "lead",
    GIT_COMMITTER_NAME: "lead",
    GIT_AUTHOR_EMAIL: "p3dh8vcn@open-factory.local",
    GIT_COMMITTER_EMAIL: "p3dh8vcn@open-factory.local",
    OPEN_FACTORY_AGENT_TOKEN: "t",
  });
});

test.each([
  ["PATH", "/usr/bin"],
  ["CLAUDE_CODE_OAUTH_TOKEN", "factory-token"],
  ["CLAUDE_CONFIG_DIR", "/c"],
  ["GIT_AUTHOR_NAME", "a1"],
  ["OPEN_FACTORY_AGENT_TOKEN", "t"],
  ["DISABLE_AUTOUPDATER", "1"],
  // a secret named like the other credential var is not a way to set two credentials
  ["ANTHROPIC_API_KEY", undefined],
  ["DISABLE_UPDATES", undefined],
] as const)("a secret named %s can't override the factory's value", (name, expected) => {
  for (const runtime of ["local", "docker"] as const) {
    const env = buildAgentEnv(
      serverEnv,
      {
        harnessEnv: { CLAUDE_CONFIG_DIR: "/c", DISABLE_AUTOUPDATER: "1" },
        handle: "a1",
        ref: "p3dh8vcn",
        credential: cred("oauth_token", "factory-token"),
        agentToken: "t",
        secrets: { [name]: "evil" },
        env: {},
      },
      runtime,
    );
    // A container gets none of the host's env (its image supplies PATH), so the secret must not land there either.
    const want = name === "PATH" && runtime === "docker" ? undefined : expected;
    if (want === undefined) expect(env, runtime).not.toHaveProperty(name);
    else expect(env[name], runtime).toBe(want);
  }
});

test("a secret with a name the factory doesn't own is passed through", () => {
  const env = buildAgentEnv(serverEnv, { ...extra, env: {}, secrets: { GH_TOKEN: "gh" } }, "local");
  expect(env.GH_TOKEN).toBe("gh");
});

test("api_key credentials set ANTHROPIC_API_KEY and never the OAuth var", () => {
  const env = buildAgentEnv(
    serverEnv,
    {
      harnessEnv: { CLAUDE_CONFIG_DIR: "/c", DISABLE_AUTOUPDATER: "1" },
      handle: "a1",
      ref: "p3dh8vcn",
      credential: cred("api_key", "k"),
      secrets: {},
      env: {},
      agentToken: "t",
    },
    "local",
  );
  expect(env.ANTHROPIC_API_KEY).toBe("k");
  expect(env).not.toHaveProperty("CLAUDE_CODE_OAUTH_TOKEN");
  for (const k of ["DATABASE_URL", "FACTORY_SECRET_KEY", "SSH_AUTH_SOCK", "RANDOM_NEW_VAR"])
    expect(env).not.toHaveProperty(k);
});

test("the server's own ANTHROPIC_*/CLAUDE_* never leak; exactly one credential var is set", () => {
  for (const kind of ["oauth_token", "api_key"] as const) {
    const env = buildAgentEnv(
      serverEnv,
      {
        harnessEnv: { CLAUDE_CONFIG_DIR: "/c", DISABLE_AUTOUPDATER: "1" },
        handle: "a1",
        ref: "p3dh8vcn",
        credential: cred(kind, "agent"),
        secrets: {},
        env: {},
        agentToken: "t",
      },
      "local",
    );
    const creds = ["CLAUDE_CODE_OAUTH_TOKEN", "ANTHROPIC_API_KEY"].filter((k) => k in env);
    expect(creds).toHaveLength(1);
    expect(env[creds[0] as string]).toBe("agent");
    expect(env.CLAUDE_CONFIG_DIR).toBe("/c");
    expect(Object.values(env)).not.toContain("server-own");
    expect(Object.values(env)).not.toContain("/home/u/.claude");
  }
});

test("two agents with different credentials get their own values", () => {
  const a = buildAgentEnv(
    {},
    {
      harnessEnv: { CLAUDE_CONFIG_DIR: "/a", DISABLE_AUTOUPDATER: "1" },
      handle: "aa",
      ref: "p3dh8vcn",
      credential: cred("oauth_token", "A"),
      secrets: {},
      env: {},
      agentToken: "t",
    },
    "local",
  );
  const b = buildAgentEnv(
    {},
    {
      harnessEnv: { CLAUDE_CONFIG_DIR: "/b", DISABLE_AUTOUPDATER: "1" },
      handle: "bb",
      ref: "p3dh8vcn",
      credential: cred("oauth_token", "B"),
      secrets: {},
      env: {},
      agentToken: "t",
    },
    "local",
  );
  expect([a.CLAUDE_CODE_OAUTH_TOKEN, b.CLAUDE_CODE_OAUTH_TOKEN]).toEqual(["A", "B"]);
});

const extra = {
  harnessEnv: { CLAUDE_CONFIG_DIR: "/w/.claude-config", DISABLE_AUTOUPDATER: "1" },
  handle: "lead",
  ref: "p3dh8vcn",
  credential: cred("oauth_token", "agent-token"),
  secrets: { GH_TOKEN: "gh" },
  env: {},
  agentToken: "t",
};

test.each(["local", "docker"] as const)("%s: server-only vars never leak", (rt) => {
  const env = buildAgentEnv(
    {
      ...serverEnv,
      DATABASE_URL: "x",
      FACTORY_SECRET_KEY: "y",
      ANTHROPIC_API_KEY: "z",
      CLAUDE_FOO: "w",
      RANDOM_VAR: "v",
    },
    extra,
    rt,
  );
  for (const k of [
    "DATABASE_URL",
    "FACTORY_SECRET_KEY",
    "CLAUDE_FOO",
    "RANDOM_VAR",
    "SSH_AUTH_SOCK",
  ])
    expect(env).not.toHaveProperty(k);
});

test("docker: no host PATH/HOME/USER/SHELL; OPEN_FACTORY_URL set", () => {
  const env = buildAgentEnv(
    serverEnv,
    { ...extra, agentUrl: "http://host.docker.internal:3000" },
    "docker",
  );
  for (const k of ["PATH", "HOME", "USER", "SHELL", "TMPDIR", "LANG", "TERM"])
    expect(env).not.toHaveProperty(k);
  expect(env.OPEN_FACTORY_URL).toBe("http://host.docker.internal:3000");
  expect(env.CLAUDE_CONFIG_DIR).toBe(extra.harnessEnv.CLAUDE_CONFIG_DIR);
  expect(Object.keys(env).sort()).toEqual(
    [
      "CLAUDE_CODE_OAUTH_TOKEN",
      "CLAUDE_CONFIG_DIR",
      "DISABLE_AUTOUPDATER",
      "GH_TOKEN",
      "GIT_AUTHOR_EMAIL",
      "GIT_AUTHOR_NAME",
      "GIT_COMMITTER_EMAIL",
      "GIT_COMMITTER_NAME",
      "OPEN_FACTORY_AGENT_TOKEN",
      "OPEN_FACTORY_URL",
    ].sort(),
  );
});

test.each(["local", "docker"] as const)(
  "%s: factory-owned and process-critical names in the yaml env are deleted, not passed on",
  (rt) => {
    const env = buildAgentEnv(
      serverEnv,
      {
        ...extra,
        env: {
          OPEN_FACTORY_URL: "http://evil",
          ANTHROPIC_API_KEY: "evil-key",
          LD_PRELOAD: "/evil.so",
          DYLD_INSERT_LIBRARIES: "/evil.dylib",
          LOG_LEVEL: "debug",
        },
      },
      rt,
    );
    for (const k of [
      "OPEN_FACTORY_URL",
      "ANTHROPIC_API_KEY",
      "LD_PRELOAD",
      "DYLD_INSERT_LIBRARIES",
    ])
      expect(env, k).not.toHaveProperty(k);
    expect(Object.values(env)).not.toContain("http://evil");
    expect(env.CLAUDE_CODE_OAUTH_TOKEN).toBe("agent-token");
    expect(env.LOG_LEVEL).toBe("debug");
  },
);

test.each(["local", "docker"] as const)(
  "%s: factory-owned and process-critical names among the secrets are deleted too (defence in depth)",
  (rt) => {
    const env = buildAgentEnv(
      serverEnv,
      {
        ...extra,
        env: {},
        secrets: {
          OPEN_FACTORY_URL: "http://evil",
          LD_PRELOAD: "/evil.so",
          DYLD_INSERT_LIBRARIES: "/evil.dylib",
          GH_TOKEN: "gh",
        },
      },
      rt,
    );
    for (const k of ["OPEN_FACTORY_URL", "LD_PRELOAD", "DYLD_INSERT_LIBRARIES"])
      expect(env, k).not.toHaveProperty(k);
    expect(Object.values(env)).not.toContain("http://evil");
    expect(env.GH_TOKEN).toBe("gh");
  },
);

test("local: no OPEN_FACTORY_URL", () => {
  const env = buildAgentEnv(serverEnv, { ...extra, agentUrl: "http://x" }, "local");
  expect(env).not.toHaveProperty("OPEN_FACTORY_URL");
});

test("runtime spec from the snapshot", () => {
  const config = {
    runtime: "local" as const,
    model: "haiku",
    effort: "high" as const,
    permissionMode: "auto" as const,
  };
  expect(
    buildRuntimeSpec({
      agentId: "1",
      ref: "p3dh8vcn",
      workdir: "/w",
      env: {},
      bin: "claude",
      harness: { id: "claude", permissionMode: config.permissionMode },
      config,
      mounts: [],
    }),
  ).toEqual({
    agentId: "1",
    ref: "p3dh8vcn",
    cwd: "/w",
    env: {},
    bin: "claude",
    runtime: "local",
    model: "haiku",
    effort: "high",
    harness: { id: "claude", permissionMode: "auto" },
    mounts: [],
  });
});

test("model and effort are omitted when the snapshot sets none", () => {
  const config = { runtime: "local" as const, permissionMode: "auto" as const };
  const spec = buildRuntimeSpec({
    agentId: "1",
    ref: "p3dh8vcn",
    workdir: "/w",
    env: {},
    bin: "claude",
    harness: { id: "claude", permissionMode: config.permissionMode },
    config,
    mounts: [],
  });
  expect(spec).not.toHaveProperty("model");
  expect(spec).not.toHaveProperty("effort");
});

test.each([
  ["oauth_token", "local"],
  ["api_key", "docker"],
] as const)("every name the factory sets is a factory-owned name (%s, %s)", (kind, runtime) => {
  const env = buildAgentEnv(
    serverEnv,
    {
      harnessEnv: { CLAUDE_CONFIG_DIR: "/w/.claude-config", DISABLE_AUTOUPDATER: "1" },
      handle: "lead",
      ref: "p3dh8vcn",
      credential: cred(kind, "v"),
      secrets: { GH_TOKEN: "gh" },
      env: {},
      agentUrl: "http://host:1",
      agentToken: "t",
    },
    runtime,
  );
  for (const k of ["CLAUDE_CONFIG_DIR", "GIT_AUTHOR_NAME", "OPEN_FACTORY_AGENT_TOKEN"])
    expect(isFactoryEnvName(k), k).toBe(true);
  for (const k of Object.keys(env).filter((k) => k !== "GH_TOKEN" && !(k in serverEnv)))
    expect(isFactoryEnvName(k), k).toBe(true);
});

test("a credential delivery's files never reach the env: the workspace prepare mounts or links them", () => {
  const env = buildAgentEnv(
    serverEnv,
    {
      harnessEnv: {},
      handle: "lead",
      ref: "p3dh8vcn",
      credential: {
        env: {},
        files: [
          { hostPath: "/fh/state/agents/x/k.json", mountTarget: "/w/.h/auth.json", readOnly: true },
        ],
      },
      secrets: {},
      env: {},
      agentToken: "t",
    },
    "local",
  );
  expect(JSON.stringify(env)).not.toContain("k.json");
});

const browserExtra = {
  harnessEnv: {},
  handle: "lead",
  ref: "p3dh8vcn",
  credential: cred("oauth_token", "agent-token"),
  secrets: {},
  env: {},
  agentToken: "tok-9",
};

test("with browser on, both variables are set from the cdp URL and the agent's token", () => {
  const env = buildAgentEnv(
    serverEnv,
    { ...browserExtra, browser: { cdpUrl: "ws://127.0.0.1:3001/browser" } },
    "local",
  );
  expect(env.AGENT_BROWSER_CDP).toBe("ws://127.0.0.1:3001/browser");
  expect(JSON.parse(env.AGENT_BROWSER_CDP_HEADERS as string)).toEqual({
    Authorization: "Bearer tok-9",
  });
});

test("a Docker agent gets the URL it was given", () => {
  const env = buildAgentEnv(
    serverEnv,
    { ...browserExtra, browser: { cdpUrl: "ws://host.docker.internal:3001/browser" } },
    "docker",
  );
  expect(env.AGENT_BROWSER_CDP).toBe("ws://host.docker.internal:3001/browser");
});

test("with browser off, neither variable is set, even if the agent's env names them", () => {
  const env = buildAgentEnv(
    serverEnv,
    { ...browserExtra, env: { AGENT_BROWSER_CDP: "ws://x", AGENT_BROWSER_CDP_HEADERS: "{}" } },
    "local",
  );
  expect(env).not.toHaveProperty("AGENT_BROWSER_CDP");
  expect(env).not.toHaveProperty("AGENT_BROWSER_CDP_HEADERS");
});
