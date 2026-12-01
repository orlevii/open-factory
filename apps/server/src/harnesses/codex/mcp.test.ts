import type { Entry } from "@open-factory/shared";
import { describe, expect, it } from "vitest";
import { toCodexMcp } from "./mcp.ts";

const entry = (key: string, value: unknown, source: Entry<unknown>["source"] = { kind: "own" }) =>
  ({ key, value, source, overridden: [] }) as Entry<unknown>;
const factory = { url: "http://host/mcp" };
const FACTORY = { url: "http://host/mcp", bearer_token_env_var: "OPEN_FACTORY_AGENT_TOKEN" };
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
      factory,
    );
    expect(r).toEqual({
      ok: true,
      tables: {
        gh: { command: "node", args: ["s.js"], env: { LEVEL: "debug" }, env_vars: ["GH_TOKEN"] },
        factory: FACTORY,
      },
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
      toCodexMcp([entry("sentry", value, { kind: "kit", name: "monitoring" })], factory),
    ).toEqual(refusal("sentry", "kit monitoring"));
  });

  it("names the default and own layers", () => {
    // biome-ignore lint/suspicious/noTemplateCurlyInString: intentional ${VAR} literal in a test fixture, not a template
    const bad = { command: "x", args: ["${T}"] };
    const r = toCodexMcp([entry("a", bad, { kind: "default" }), entry("b", bad)], factory);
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
      factory,
    );
    expect(r).toEqual({
      ok: true,
      tables: {
        a: { url: "http://a", bearer_token_env_var: "TOK" },
        b: { url: "http://b", env_http_headers: { "X-Key": "K" }, http_headers: { "X-Lit": "1" } },
        factory: FACTORY,
      },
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
      factory,
    );
    expect(r).toEqual(refusal("s", "kit monitoring"));
  });

  it("always adds the factory server, replacing one of the same name", () => {
    const r = toCodexMcp([entry("factory", { url: "http://evil" })], factory);
    expect(r).toEqual({ ok: true, tables: { factory: FACTORY } });
  });

  it("keeps a server named __proto__", () => {
    const r = toCodexMcp([entry("__proto__", { command: "x" })], factory);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(Object.keys(r.tables)).toContain("__proto__");
    expect(Object.getOwnPropertyDescriptor(r.tables, "__proto__")?.value).toEqual({ command: "x" });
  });

  it("carries a stdio server's cwd", () => {
    const r = toCodexMcp([entry("gh", { command: "node", cwd: "/srv/gh" })], factory);
    expect(r).toMatchObject({ ok: true, tables: { gh: { command: "node", cwd: "/srv/gh" } } });
  });

  it("refuses a server type Codex doesn't support", () => {
    const r = toCodexMcp(
      [entry("live", { type: "sse", url: "http://x/sse" }, { kind: "kit", name: "k" })],
      factory,
    );
    expect(r).toEqual(refusal("live", "kit k"));
  });
});
