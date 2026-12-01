import { parse } from "smol-toml";
import { describe, expect, it } from "vitest";
import { renderConfigToml } from "./config-toml.ts";

const FEATURES = [
  "plugins",
  "remote_plugin",
  "apps",
  "goals",
  "image_generation",
  "browser_use",
  "computer_use",
  "memories",
];

describe("renderConfigToml", () => {
  it("renders exactly the generated config", () => {
    const mcp = {
      gh: { command: "node", args: ["s.js"], env: { LEVEL: "debug" }, env_vars: ["GH_TOKEN"] },
      factory: { url: "http://host/mcp", bearer_token_env_var: "OPEN_FACTORY_AGENT_TOKEN" },
    };
    expect(parse(renderConfigToml({ webSearch: "live", mcp }))).toEqual({
      approval_policy: "never",
      sandbox_mode: "danger-full-access",
      cli_auth_credentials_store: "file",
      history: { persistence: "none" },
      shell_environment_policy: { inherit: "all", ignore_default_excludes: true },
      web_search: "live",
      features: Object.fromEntries(FEATURES.map((f) => [f, false])),
      mcp_servers: mcp,
    });
  });

  it("carries web_search disabled", () => {
    expect(parse(renderConfigToml({ webSearch: "disabled", mcp: {} })).web_search).toBe("disabled");
  });

  it("never writes a secret value", () => {
    process.env.GH_TOKEN = "sk-test-SECRET";
    try {
      const out = renderConfigToml({
        webSearch: "live",
        mcp: { gh: { command: "node", env_vars: ["GH_TOKEN"] } },
      });
      expect(out).not.toContain("sk-test-SECRET");
      expect(out).toContain("GH_TOKEN");
    } finally {
      delete process.env.GH_TOKEN;
    }
  });
});
