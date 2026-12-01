import { describe, expect, it } from "vitest";
import { z } from "zod";
import {
  CONFIG_LIMITS,
  CONFIG_MSG,
  envMapSchema,
  schemaIssueMessage,
  secretsMapSchema,
  strict,
} from "./config-base.ts";
import { isFactoryEnvName } from "./env-names.ts";
import { MSG } from "./messages.ts";
import { MODEL_MSG } from "./models.ts";

describe("config-base", () => {
  it("keeps every message at 40 characters or fewer", () => {
    for (const m of [...Object.values(CONFIG_MSG), ...Object.values(MODEL_MSG)])
      expect(m.length).toBeLessThanOrEqual(40);
  });
  it("isFactoryEnvName", () => {
    expect(isFactoryEnvName("CLAUDE_CONFIG_DIR")).toBe(true);
    expect(isFactoryEnvName("OPEN_FACTORY_URL")).toBe(true);
    expect(isFactoryEnvName("GH_TOKEN")).toBe(false);
    expect(isFactoryEnvName("GIT_COMMITTER_EMAIL")).toBe(true);
  });
  describe("strict", () => {
    const s = strict({ a: z.string().optional() });
    it("refuses each unknown key with the constant message, the key in the path only", () => {
      const r = s.safeParse({ a: "x", modle: "opus", "sk-secret": 1 });
      expect(r.error?.issues.map((i) => [i.path, i.message])).toEqual([
        [["modle"], CONFIG_MSG.unknownField],
        [["sk-secret"], CONFIG_MSG.unknownField],
      ]);
    });
    it("refuses inherited names such as constructor and toString", () => {
      for (const k of ["constructor", "toString", "__proto__"]) {
        const r = s.safeParse(JSON.parse(`{"${k}": 1}`));
        expect(r.error?.issues.map((i) => i.path)).toEqual([[k]]);
      }
    });
  });
  describe("envMapSchema", () => {
    it("accepts valid names and refuses bad ones with a constant message", () => {
      expect(envMapSchema.safeParse({ LOG_LEVEL: "debug" }).success).toBe(true);
      for (const name of ["1BAD", "A-B", "bad name"]) {
        const r = envMapSchema.safeParse({ [name]: "x" });
        expect(r.error?.issues.map((i) => i.message)).toEqual([CONFIG_MSG.envName]);
      }
    });
    it("counts bytes for the value limit and caps entries at 200", () => {
      const wide = "é".repeat(CONFIG_LIMITS.value / 2 + 1); // 32K+2 bytes
      expect(envMapSchema.safeParse({ A: wide }).success).toBe(false);
      expect(envMapSchema.safeParse({ A: "é".repeat(CONFIG_LIMITS.value / 2) }).success).toBe(true);
      const n = (k: number) =>
        Object.fromEntries(Array.from({ length: k }, (_, i) => [`K${i}`, "x"]));
      expect(envMapSchema.safeParse(n(200)).success).toBe(true);
      expect(envMapSchema.safeParse(n(201)).success).toBe(false);
    });
    it("never echoes a value in an error", () => {
      const secret = "sk-ant-api03-AbCdEf0123456789_realistic-looking-key";
      const r = envMapSchema.safeParse({ "bad name": secret });
      expect(r.success).toBe(false);
      expect(JSON.stringify(r.error?.issues)).not.toContain(secret);
    });
  });
  // A pasted token that matches none of the redaction shapes: only the issue's shape can keep it out.
  describe("a token in an env-name position reaches no path or message", () => {
    const TOKEN = "sk-proj-AbCdEf123";
    const shown = (r: { error?: { issues: { path: PropertyKey[]; message: string }[] } }) =>
      JSON.stringify(
        r.error?.issues.map((i) => {
          const path = i.path.map(String).join(".");
          return [path, schemaIssueMessage(path, i.message)];
        }),
      );
    it("env: a bad name is reported at the map, with a constant message", () => {
      for (const value of ["x", 5]) {
        const r = envMapSchema.safeParse({ [TOKEN]: value });
        expect(r.success).toBe(false);
        expect(r.error?.issues.map((i) => i.path)).toEqual([[]]);
        expect(shown(r)).not.toContain(TOKEN);
      }
    });
    it("env: a good name keeps its path; its messages stay constant", () => {
      const r = envMapSchema.safeParse({ GOOD: 5 });
      expect(r.error?.issues.map((i) => [i.path, i.message])).toEqual([
        [["GOOD"], CONFIG_MSG.envValue],
      ]);
      expect(schemaIssueMessage("env.GOOD", CONFIG_MSG.envValue)).toBe(CONFIG_MSG.envValue);
      expect(schemaIssueMessage("env.GOOD", CONFIG_MSG.valueTooLong)).toBe(CONFIG_MSG.valueTooLong);
    });
    it("secrets: a bad name with a bad key is reported at the map only", () => {
      for (const key of ["GH", 5, "github-token"]) {
        const r = secretsMapSchema.safeParse({ [TOKEN]: key });
        expect(r.success).toBe(false);
        for (const i of r.error?.issues ?? []) expect(i.path).toEqual([]);
        expect(shown(r)).not.toContain(TOKEN);
      }
    });
    it("secrets: a good name with a bad key keeps its path and a constant message", () => {
      const r = secretsMapSchema.safeParse({ GH_TOKEN: "GH" });
      expect(r.error?.issues.map((i) => [i.path, i.message])).toEqual([
        [["GH_TOKEN"], MSG.secretKeySyntax],
      ]);
      expect(schemaIssueMessage("secrets.GH_TOKEN", MSG.secretKeySyntax)).toBe(MSG.secretKeySyntax);
      expect(secretsMapSchema.safeParse({ GH_TOKEN: "github-token" }).success).toBe(true);
    });
  });
});
