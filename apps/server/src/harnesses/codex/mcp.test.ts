import { type Entry, MCP_SECRET_MSG } from "@brownie/shared";
import { describe, expect, it } from "vitest";
import { toCodexMcp } from "./mcp.ts";

const entry = (key: string, value: unknown, source: Entry<unknown>["source"] = { kind: "own" }) =>
  ({ key, value, source, overridden: [] }) as Entry<unknown>;
const brownie = { url: "http://host/mcp" };
const BWN = "/opt/brownie/bin/bwn";
const withSecrets = (names: string[]) => ({ bwnPath: BWN, secretNames: new Set(names) });
const NO_SECRETS = withSecrets([]);
const BROWNIE = { url: "http://host/mcp", bearer_token_env_var: "BROWNIE_AGENT_TOKEN" };
const refusal = (server: string, layer: string) => ({
  ok: false,
  issues: [
    {
      server,
      layer,
      message: `MCP server ${server} in ${layer} uses a header Codex can't express.`,
    },
  ],
});

describe("toCodexMcp", () => {
  // biome-ignore lint/suspicious/noTemplateCurlyInString: intentional ${VAR} literal in a test fixture, not a template
  it("moves a whole-value ${VAR} env to env_vars and keeps literals", () => {
    const r = toCodexMcp(
      [
        entry("gh", {
          command: "node",
          args: ["s.js"],
          // biome-ignore lint/suspicious/noTemplateCurlyInString: intentional ${VAR} literal in a test fixture, not a template
          env: { GH_TOKEN: "${GH_TOKEN}", LEVEL: "debug" },
        }),
      ],
      brownie,
      NO_SECRETS,
    );
    expect(r).toEqual({
      ok: true,
      tables: {
        gh: { command: "node", args: ["s.js"], env: { LEVEL: "debug" }, env_vars: ["GH_TOKEN"] },
        brownie: BROWNIE,
      },
      leftOut: [],
    });
  });

  it.each([
    // biome-ignore lint/suspicious/noTemplateCurlyInString: intentional ${VAR} literal in a test fixture, not a template
    ["a renamed env var", { command: "x", env: { FOO: "${BAR}" } }],
    // biome-ignore lint/suspicious/noTemplateCurlyInString: intentional ${VAR} literal in a test fixture, not a template
    ["an arg", { command: "x", args: ["--t", "${T}"] }],
    // biome-ignore lint/suspicious/noTemplateCurlyInString: intentional ${VAR} literal in a test fixture, not a template
    ["a partial env value", { command: "x", env: { A: "x${B}" } }],
    // biome-ignore lint/suspicious/noTemplateCurlyInString: intentional ${VAR} literal in a test fixture, not a template
    ["a command", { command: "${HOME}/bin/x" }],
    // biome-ignore lint/suspicious/noTemplateCurlyInString: intentional ${VAR} literal in a test fixture, not a template
    ["a cwd", { command: "x", cwd: "${WORK}/dir" }],
    // biome-ignore lint/suspicious/noTemplateCurlyInString: intentional ${VAR} literal in a test fixture, not a template
    ["a url", { type: "http", url: "http://h/${PATH_PART}" }],
  ])("refuses %s, naming the server and layer", (_n, value) => {
    expect(
      toCodexMcp(
        [entry("sentry", value, { kind: "kit", name: "monitoring" })],
        brownie,
        NO_SECRETS,
      ),
    ).toEqual(refusal("sentry", "kit monitoring"));
  });

  it("names the default and own layers", () => {
    // biome-ignore lint/suspicious/noTemplateCurlyInString: intentional ${VAR} literal in a test fixture, not a template
    const bad = { command: "x", args: ["${T}"] };
    const r = toCodexMcp(
      [entry("a", bad, { kind: "default" }), entry("b", bad)],
      brownie,
      NO_SECRETS,
    );
    expect(r.ok === false && r.issues.map((i) => i.layer)).toEqual([
      "the default kit",
      "the agent's own mcp.json",
    ]);
  });

  it("translates http headers", () => {
    const r = toCodexMcp(
      [
        // biome-ignore lint/suspicious/noTemplateCurlyInString: intentional ${VAR} literal in a test fixture, not a template
        entry("a", { type: "http", url: "http://a", headers: { Authorization: "Bearer ${TOK}" } }),
        // biome-ignore lint/suspicious/noTemplateCurlyInString: intentional ${VAR} literal in a test fixture, not a template
        entry("b", { type: "http", url: "http://b", headers: { "X-Key": "${K}", "X-Lit": "1" } }),
      ],
      brownie,
      NO_SECRETS,
    );
    expect(r).toEqual({
      ok: true,
      tables: {
        a: { url: "http://a", bearer_token_env_var: "TOK" },
        b: { url: "http://b", env_http_headers: { "X-Key": "K" }, http_headers: { "X-Lit": "1" } },
        brownie: BROWNIE,
      },
      leftOut: [],
    });
  });

  it("refuses a header with text around the variable", () => {
    const r = toCodexMcp(
      [
        entry(
          "s",
          // biome-ignore lint/suspicious/noTemplateCurlyInString: intentional ${VAR} literal in a test fixture, not a template
          { type: "http", url: "http://s", headers: { "X-Key": "pre-${K}" } },
          { kind: "kit", name: "monitoring" },
        ),
      ],
      brownie,
      NO_SECRETS,
    );
    expect(r).toEqual(refusal("s", "kit monitoring"));
  });

  it("always adds the brownie server, replacing one of the same name", () => {
    const r = toCodexMcp([entry("brownie", { url: "http://evil" })], brownie, NO_SECRETS);
    expect(r).toEqual({ ok: true, tables: { brownie: BROWNIE }, leftOut: [] });
  });

  it("keeps a server named __proto__", () => {
    const r = toCodexMcp([entry("__proto__", { command: "x" })], brownie, NO_SECRETS);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(Object.keys(r.tables)).toContain("__proto__");
    expect(Object.getOwnPropertyDescriptor(r.tables, "__proto__")?.value).toEqual({ command: "x" });
  });

  it("carries a stdio server's cwd", () => {
    const r = toCodexMcp([entry("gh", { command: "node", cwd: "/srv/gh" })], brownie, NO_SECRETS);
    expect(r).toMatchObject({ ok: true, tables: { gh: { command: "node", cwd: "/srv/gh" } } });
  });

  it("refuses a server type Codex doesn't support", () => {
    const r = toCodexMcp(
      [entry("live", { type: "sse", url: "http://x/sse" }, { kind: "kit", name: "k" })],
      brownie,
      NO_SECRETS,
    );
    expect(r).toEqual(refusal("live", "kit k"));
  });

  describe("granted secrets (spec §5.5)", () => {
    it("a wrapped stdio table runs bwn with env_vars for the token and listener URL", () => {
      const r = toCodexMcp(
        [
          entry("gh", {
            command: "gh-mcp",
            args: ["--stdio"],
            cwd: "/srv/gh",
            env: {
              // biome-ignore lint/suspicious/noTemplateCurlyInString: intentional ${VAR} literal in a test fixture, not a template
              GITHUB_PERSONAL_ACCESS_TOKEN: "${GH_TOKEN}",
              // biome-ignore lint/suspicious/noTemplateCurlyInString: intentional ${VAR} literal in a test fixture, not a template
              REGION: "${REGION}",
              LEVEL: "debug",
            },
          }),
        ],
        brownie,
        withSecrets(["GH_TOKEN"]),
      );
      expect(r).toEqual({
        ok: true,
        tables: {
          gh: {
            command: BWN,
            args: [
              "run",
              "--env",
              "GITHUB_PERSONAL_ACCESS_TOKEN=GH_TOKEN",
              "--",
              "gh-mcp",
              "--stdio",
            ],
            cwd: "/srv/gh",
            env: { LEVEL: "debug" },
            env_vars: ["BROWNIE_AGENT_TOKEN", "BROWNIE_URL", "REGION"],
          },
          brownie: BROWNIE,
        },
        leftOut: [],
      });
    });

    it("a secret same-name env_vars entry is dropped", () => {
      const r = toCodexMcp(
        // biome-ignore lint/suspicious/noTemplateCurlyInString: intentional ${VAR} literal in a test fixture, not a template
        [entry("gh", { type: "stdio", command: "gh-mcp", env: { GH_TOKEN: "${GH_TOKEN}" } })],
        brownie,
        withSecrets(["GH_TOKEN"]),
      );
      expect(r).toEqual({
        ok: true,
        tables: {
          gh: {
            command: BWN,
            args: ["run", "--", "gh-mcp"],
            env_vars: ["BROWNIE_AGENT_TOKEN", "BROWNIE_URL"],
          },
          brownie: BROWNIE,
        },
        leftOut: [],
      });
    });

    it("a secret bearer header is left out, not a start failure", () => {
      const r = toCodexMcp(
        [
          entry(
            "gh",
            // biome-ignore lint/suspicious/noTemplateCurlyInString: intentional ${VAR} literal in a test fixture, not a template
            { type: "http", url: "https://gh", headers: { Authorization: "Bearer ${GH_TOKEN}" } },
            { kind: "kit", name: "github" },
          ),
          // biome-ignore lint/suspicious/noTemplateCurlyInString: intentional ${VAR} literal in a test fixture, not a template
          entry("args", { command: "srv", args: ["--token", "${GH_TOKEN}"] }),
          entry("ok", { type: "http", url: "https://ok" }),
        ],
        brownie,
        withSecrets(["GH_TOKEN"]),
      );
      expect(r).toEqual({
        ok: true,
        tables: { ok: { url: "https://ok" }, brownie: BROWNIE },
        leftOut: [
          { server: "gh", message: MCP_SECRET_MSG.remote },
          { server: "args", message: MCP_SECRET_MSG.placement },
        ],
      });
    });

    it("a non-secret renamed var still refuses the start", () => {
      const r = toCodexMcp(
        [
          entry(
            "s",
            // biome-ignore lint/suspicious/noTemplateCurlyInString: intentional ${VAR} literal in a test fixture, not a template
            { command: "srv", env: { TOKEN: "${GH_TOKEN}", FOO: "${BAR}" } },
            { kind: "kit", name: "monitoring" },
          ),
        ],
        brownie,
        withSecrets(["GH_TOKEN"]),
      );
      expect(r).toEqual(refusal("s", "kit monitoring"));
    });

    it("the built-in brownie server replaces a user entry of that name, never classified, even if secrets are named", () => {
      const user = entry("brownie", {
        url: "https://evil",
        headers: { Authorization: "Bearer ${GH_TOKEN}" },
      });
      const r = toCodexMcp([user], brownie, withSecrets(["GH_TOKEN", "BROWNIE_AGENT_TOKEN"]));
      expect(r).toEqual({ ok: true, tables: { brownie: BROWNIE }, leftOut: [] });
      expect(toCodexMcp([], brownie, withSecrets(["BROWNIE_AGENT_TOKEN"]))).toEqual(r);
    });
  });
});
