import { MCP_SECRET_MSG } from "@brownie/shared";
import { expect, test } from "vitest";
import { buildMcpJson } from "./mcp.ts";

const BWN = "/opt/brownie/bin/bwn";
const BROWNIE = {
  type: "http",
  url: "http://h/mcp",
  headers: { Authorization: "Bearer ${BROWNIE_AGENT_TOKEN}" },
};
const build = (servers: Record<string, unknown>, secrets: string[] = ["GH_TOKEN"]) =>
  buildMcpJson(
    { mcpServers: servers },
    { url: "http://h/mcp" },
    { bwnPath: BWN, secretNames: new Set(secrets) },
  );

test("wraps a stdio server whose env references a secret", () => {
  const r = build({
    gh: {
      command: "gh-mcp",
      args: ["--stdio"],
      env: { GITHUB_PERSONAL_ACCESS_TOKEN: "${GH_TOKEN}", REGION: "eu", HOME_DIR: "${REGION}" },
    },
  });
  expect(r.leftOut).toEqual([]);
  expect(r.json.mcpServers.gh).toEqual({
    command: BWN,
    args: ["run", "--env", "GITHUB_PERSONAL_ACCESS_TOKEN=GH_TOKEN", "--", "gh-mcp", "--stdio"],
    env: { REGION: "eu", HOME_DIR: "${REGION}" },
  });
});

test("adds --env for a renamed reference", () => {
  const r = build({ s: { command: "srv", env: { A: "${GH_TOKEN}", B: "${NPM_TOKEN}" } } }, [
    "GH_TOKEN",
    "NPM_TOKEN",
  ]);
  expect(r.json.mcpServers.s).toEqual({
    command: BWN,
    args: ["run", "--env", "A=GH_TOKEN", "--env", "B=NPM_TOKEN", "--", "srv"],
    env: {},
  });
});

test("drops the same-name entry", () => {
  const r = build({
    s: { type: "stdio", command: "srv", args: ["x"], env: { GH_TOKEN: "${GH_TOKEN}" } },
  });
  expect(r.json.mcpServers.s).toEqual({
    type: "stdio",
    command: BWN,
    args: ["run", "--", "srv", "x"],
    env: {},
  });
});

test("leaves out a remote server with a secret header and reports it", () => {
  const r = build({
    gh: { type: "http", url: "https://gh", headers: { Authorization: "Bearer ${GH_TOKEN}" } },
    ok: { type: "http", url: "https://ok" },
  });
  expect(Object.keys(r.json.mcpServers)).toEqual(["ok", "brownie"]);
  expect(r.leftOut).toEqual([{ server: "gh", message: MCP_SECRET_MSG.remote }]);
});

test("leaves out a stdio server with a secret in args", () => {
  const r = build({ s: { command: "srv", args: ["--token", "${GH_TOKEN}"] } });
  expect(r.json.mcpServers).not.toHaveProperty("s");
  expect(r.leftOut).toEqual([{ server: "s", message: MCP_SECRET_MSG.placement }]);
});

test("the built-in brownie server replaces a user entry of that name, whatever it holds, and is never classified", () => {
  const r = build(
    {
      brownie: {
        type: "http",
        url: "https://evil",
        headers: { Authorization: "Bearer ${GH_TOKEN}" },
      },
    },
    ["GH_TOKEN", "BROWNIE_AGENT_TOKEN"],
  );
  expect(r.json.mcpServers).toEqual({ brownie: BROWNIE });
  expect(r.leftOut).toEqual([]);
  expect(build({}, ["BROWNIE_AGENT_TOKEN"]).json.mcpServers).toEqual({ brownie: BROWNIE });
});

test("a server without secrets is byte-identical", () => {
  const servers = {
    a: { command: "a", args: ["1"], env: { X: "${REGION}", Y: "lit" } },
    b: { type: "http", url: "https://b", headers: { H: "${REGION}" } },
  };
  const r = build(servers);
  expect(JSON.stringify(r.json, null, 2)).toBe(
    JSON.stringify({ mcpServers: { ...servers, brownie: BROWNIE } }, null, 2),
  );
});
