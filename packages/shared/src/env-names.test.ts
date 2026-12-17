import { describe, expect, test } from "vitest";
import {
  ENV_NAME,
  isBrownieEnvName,
  isRefusedEnv,
  isReservedEnvName,
  isStrictEnvDisplayName,
} from "./env-names.ts";

describe("env names (spec §7.4)", () => {
  test("tier 1 refuses Brownie-owned names, process-critical names and bad syntax, for everyone", () => {
    for (const n of [
      "CLAUDE_CONFIG_DIR",
      "CODEX_HOME",
      "CLAUDE_CODE_OAUTH_TOKEN",
      "ANTHROPIC_API_KEY",
      "DISABLE_AUTOUPDATER",
      "BROWNIE_URL",
      "PATH",
      "HOME",
      "USER",
      "SHELL",
      "TMPDIR",
      "LD_PRELOAD",
      "LD_ANYTHING",
      "DYLD_INSERT_LIBRARIES",
      "1BAD",
      "A-B",
    ])
      expect(isReservedEnvName(n), n).toBe(true);
    for (const n of [
      "GH_TOKEN",
      "LOG_LEVEL",
      "HTTPS_PROXY",
      "CLAUDE_CODE_MAX_OUTPUT_TOKENS",
      // Brownie sets no git identity: an agent's env may name its own.
      "GIT_AUTHOR_NAME",
      "GIT_AUTHOR_EMAIL",
      "GIT_COMMITTER_NAME",
      "GIT_COMMITTER_EMAIL",
    ])
      expect(isReservedEnvName(n), n).toBe(false);
  });

  test("tier 2 adds proxies, TLS, loaders and Claude Code names for agent actors, case-insensitively", () => {
    for (const n of [
      "HTTPS_PROXY",
      "hTTps_Proxy",
      "NODE_OPTIONS",
      "CLAUDE_CODE_MAX_OUTPUT_TOKENS",
      "X_HELPER",
    ])
      expect(isRefusedEnv(n), n).toBe(true);
    // Everything tier 1 refuses, tier 2 refuses too.
    for (const n of ["CLAUDE_CONFIG_DIR", "HOME", "LD_PRELOAD"])
      expect(isRefusedEnv(n), n).toBe(true);
    for (const n of ["LOG_LEVEL", "GH_TOKEN", "HELPER_X"]) expect(isRefusedEnv(n), n).toBe(false);
  });

  test("tier 2 refuses Codex and OpenAI names for agents; tier 1 leaves them to humans", () => {
    // CODEX_HOME is Brownie's own (it points Codex at the generated config): tier 1, above.
    for (const n of ["OPENAI_API_KEY", "CODEX_API_KEY", "CODEX_FOO", "OPENAI_ORG"]) {
      expect(isRefusedEnv(n), n).toBe(true);
      expect(isReservedEnvName(n), n).toBe(false);
    }
  });

  test("a BROWNIE_ name is reserved, an unrelated one isn't", () => {
    expect(isBrownieEnvName("BROWNIE_ANYTHING")).toBe(true);
    expect(isBrownieEnvName("MY_VAR")).toBe(false);
  });

  test("Brownie's names and the syntax live here; the secret-name rule is gone", async () => {
    expect(isBrownieEnvName("DISABLE_AUTOUPDATER")).toBe(true);
    expect(isBrownieEnvName("GH_TOKEN")).toBe(false);
    expect(ENV_NAME.test("A_1")).toBe(true);
    expect("isReservedSecretName" in (await import("./env-names.ts"))).toBe(false);
  });

  // What isReservedSecretName protected for everyone is tier 1 now (spec §7.4).
  test("tier 1 covers the Brownie-owned and process-critical names the secret-name rule held", () => {
    for (const n of [
      "PATH",
      "HOME",
      "USER",
      "SHELL",
      "TMPDIR",
      "LD_PRELOAD",
      "DYLD_LIBRARY_PATH",
      "BROWNIE_AGENT_TOKEN",
      "CLAUDE_CONFIG_DIR",
      "CLAUDE_CODE_OAUTH_TOKEN",
      "ANTHROPIC_API_KEY",
    ])
      expect(isReservedEnvName(n), n).toBe(true);
  });
});

test("isStrictEnvDisplayName: upper-case names of at most 64 characters", () => {
  for (const n of ["GH_TOKEN", "_X", "A1"]) expect(isStrictEnvDisplayName(n)).toBe(true);
  for (const n of ["gh_token", "1A", "A-B", "", "A".repeat(65), "A B"])
    expect(isStrictEnvDisplayName(n)).toBe(false);
  expect(isStrictEnvDisplayName("A".repeat(64))).toBe(true);
});
