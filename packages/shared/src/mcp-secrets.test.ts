import { describe, expect, it } from "vitest";
import { MCP_SECRET_MSG, planMcpSecrets } from "./mcp-secrets.ts";

const S = new Set(["GH_TOKEN", "API_KEY"]);

describe("planMcpSecrets", () => {
  it("a server with no secret reference is plain", () => {
    expect(planMcpSecrets({ command: "x", args: ["a"], env: { A: "b" } }, S)).toEqual({
      kind: "plain",
    });
  });
  it("a non-secret ${LOG} reference stays plain", () => {
    expect(planMcpSecrets({ command: "x", env: { L: "${LOG}" }, args: ["${LOG}"] }, S)).toEqual({
      kind: "plain",
    });
  });
  it("a secret in a remote url is refused as remote", () => {
    expect(planMcpSecrets({ url: "https://h/?k=${API_KEY}" }, S)).toEqual({
      kind: "refused",
      reason: "remote",
      path: ["url"],
    });
  });
  it("a secret in a remote header is refused as remote", () => {
    expect(
      planMcpSecrets({ url: "https://h", headers: { Authorization: "Bearer ${GH_TOKEN}" } }, S),
    ).toEqual({ kind: "refused", reason: "remote", path: ["headers", "Authorization"] });
  });
  it("a remote server with only non-secret references is plain", () => {
    expect(planMcpSecrets({ url: "https://h", headers: { A: "${LOG}" } }, S)).toEqual({
      kind: "plain",
    });
  });
  it("a secret in command, args or cwd is refused as placement", () => {
    expect(planMcpSecrets({ command: "${GH_TOKEN}" }, S)).toEqual({
      kind: "refused",
      reason: "placement",
      path: ["command"],
    });
    expect(planMcpSecrets({ command: "x", args: ["a", "--k=${API_KEY}"] }, S)).toEqual({
      kind: "refused",
      reason: "placement",
      path: ["args", 1],
    });
    expect(planMcpSecrets({ command: "x", cwd: "/${API_KEY}" }, S)).toEqual({
      kind: "refused",
      reason: "placement",
      path: ["cwd"],
    });
  });
  it("a secret mixed with text in an env value is refused, and the path points at it", () => {
    expect(planMcpSecrets({ command: "x", env: { OK: "1", H: "Bearer ${GH_TOKEN}" } }, S)).toEqual({
      kind: "refused",
      reason: "placement",
      path: ["env", "H"],
    });
  });
  it("a whole-value env secret with another name is aliased and dropped", () => {
    expect(planMcpSecrets({ command: "x", env: { TOKEN: "${GH_TOKEN}" } }, S)).toEqual({
      kind: "wrap",
      aliases: [["TOKEN", "GH_TOKEN"]],
      dropEnv: ["TOKEN"],
    });
  });
  it("same-name GH_TOKEN is dropped with no alias", () => {
    expect(planMcpSecrets({ command: "x", env: { GH_TOKEN: "${GH_TOKEN}" } }, S)).toEqual({
      kind: "wrap",
      aliases: [],
      dropEnv: ["GH_TOKEN"],
    });
  });
  it("a refusal wins over a wrap", () => {
    const plan = planMcpSecrets(
      { command: "x", args: ["${API_KEY}"], env: { T: "${GH_TOKEN}" } },
      S,
    );
    expect(plan.kind).toBe("refused");
  });
  it("url plus command: a secret in args is refused, not skipped", () => {
    expect(planMcpSecrets({ url: "https://h", command: "x", args: ["${GH_TOKEN}"] }, S)).toEqual({
      kind: "refused",
      reason: "remote",
      path: ["args", 0],
    });
  });
  it("url plus a whole-value env secret is refused, never wrapped", () => {
    expect(planMcpSecrets({ url: "https://h", command: "x", env: { K: "${API_KEY}" } }, S)).toEqual(
      { kind: "refused", reason: "remote", path: ["env", "K"] },
    );
  });
  it("url header refusal still wins over other fields", () => {
    expect(
      planMcpSecrets({ url: "https://h", args: ["${GH_TOKEN}"], headers: { A: "${GH_TOKEN}" } }, S),
    ).toEqual({ kind: "refused", reason: "remote", path: ["headers", "A"] });
  });
  it("neither url nor command with a secret reference is refused", () => {
    expect(planMcpSecrets({ args: ["${GH_TOKEN}"] }, S)).toEqual({
      kind: "refused",
      reason: "placement",
      path: ["args", 0],
    });
    expect(planMcpSecrets({ env: { K: "${API_KEY}" } }, S)).toEqual({
      kind: "refused",
      reason: "placement",
      path: ["env", "K"],
    });
  });
  it("non-conforming containers that reference a secret are refused", () => {
    const placement = (path: (string | number)[]) => ({
      kind: "refused",
      reason: "placement",
      path,
    });
    expect(planMcpSecrets({ command: "x", args: "${GH_TOKEN}" }, S)).toEqual(placement(["args"]));
    expect(planMcpSecrets({ command: "x", env: ["${GH_TOKEN}"] }, S)).toEqual(
      placement(["env", 0]),
    );
    expect(planMcpSecrets({ command: "x", env: "${GH_TOKEN}" }, S)).toEqual(placement(["env"]));
    expect(planMcpSecrets({ command: "x", env: { A: ["${GH_TOKEN}"] } }, S)).toEqual(
      placement(["env", "A", 0]),
    );
    expect(planMcpSecrets({ command: "x", env: { A: { b: "${GH_TOKEN}" } } }, S)).toEqual(
      placement(["env", "A", "b"]),
    );
    expect(planMcpSecrets({ command: "x", args: [["${GH_TOKEN}"]] }, S)).toEqual(
      placement(["args", 0, 0]),
    );
    expect(planMcpSecrets({ command: "x", env: { "${GH_TOKEN}": "1" } }, S)).toEqual(
      placement(["env", "${GH_TOKEN}"]),
    );
    expect(planMcpSecrets({ url: "https://h", headers: "${GH_TOKEN}" }, S)).toEqual({
      kind: "refused",
      reason: "remote",
      path: ["headers"],
    });
  });
  it("a whole value with a default is refused as placement", () => {
    expect(planMcpSecrets({ command: "x", env: { K: "${GH_TOKEN:-d}" } }, S)).toEqual({
      kind: "refused",
      reason: "placement",
      path: ["env", "K"],
    });
  });
  it("several whole-value envs keep their order", () => {
    expect(
      planMcpSecrets(
        { command: "x", env: { A: "${API_KEY}", B: "${GH_TOKEN}", GH_TOKEN: "${GH_TOKEN}" } },
        S,
      ),
    ).toEqual({
      kind: "wrap",
      aliases: [
        ["A", "API_KEY"],
        ["B", "GH_TOKEN"],
      ],
      dropEnv: ["A", "B", "GH_TOKEN"],
    });
  });
  it("a wrap with a secret hiding in an unexpected field is refused", () => {
    expect(
      planMcpSecrets({ command: "x", env: { K: "${API_KEY}" }, foo: "${GH_TOKEN}" }, S),
    ).toEqual({ kind: "refused", reason: "placement", path: ["foo"] });
    expect(
      planMcpSecrets({ command: "x", env: { K: "${API_KEY}" }, foo: { a: ["${API_KEY}"] } }, S),
    ).toEqual({ kind: "refused", reason: "placement", path: ["foo", "a", 0] });
  });
  it("non-secret references elsewhere stay plain", () => {
    expect(planMcpSecrets({ foo: "${LOG}", command: "x", bar: ["${LOG:-d}"] }, S)).toEqual({
      kind: "plain",
    });
    expect(planMcpSecrets({ command: "x", env: { K: "${API_KEY}" }, foo: "${LOG}" }, S)).toEqual({
      kind: "wrap",
      aliases: [["K", "API_KEY"]],
      dropEnv: ["K"],
    });
  });
  it("tolerates non-objects", () => {
    expect(planMcpSecrets(null, S)).toEqual({ kind: "plain" });
    expect(planMcpSecrets("x", S)).toEqual({ kind: "plain" });
  });
  it("carries the copy", () => {
    expect(MCP_SECRET_MSG.remote).toBe(
      "Secrets can't go in a remote server's headers: the agent would be able to read them. Run the server locally (stdio) instead.",
    );
    expect(MCP_SECRET_MSG.placement).toBe(
      'Secrets can only be a whole env value of a local server: set `NAME: "${SECRET}"` in its env.',
    );
  });
});
