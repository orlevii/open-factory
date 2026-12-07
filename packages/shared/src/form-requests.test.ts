import { describe, expect, it } from "vitest";
import {
  answerBodySchema,
  formFieldSchema,
  looksSecret,
  matchExistingSecret,
  requestFormArgsSchema,
  secretKeyFor,
} from "./form-requests.ts";

describe("looksSecret", () => {
  it.each([
    ["Deploy password", true],
    ["API_KEY", true],
    ["private-key", true],
    ["Api key", true],
    ["DB_PASSPHRASE", true],
    ["github_token", true],
    ["Client Secret", true],
    ["AWS credentials", true],
    ["Release branch", false],
    ["Project name", false],
    ["Monkey", false],
  ])("%s -> %s", (s, want) => {
    expect(looksSecret(s)).toBe(want);
  });
});

describe("secretKeyFor", () => {
  it.each([
    ["GH_TOKEN", "gh-token"],
    ["AWS_SECRET_ACCESS_KEY", "aws-secret-access-key"],
    ["token", "token"],
  ])("%s -> %s", (env, key) => {
    expect(secretKeyFor(env)).toBe(key);
  });
});

describe("matchExistingSecret", () => {
  const secrets = [
    { key: "gh-token", displayName: "GitHub token" },
    { key: "npm", displayName: "NPM publish" },
  ];
  it("matches by key", () => {
    expect(matchExistingSecret({ name: "GH_TOKEN", label: "Whatever" }, secrets)).toBe("gh-token");
  });
  it("matches by display name, case-insensitively", () => {
    expect(matchExistingSecret({ name: "NPM_TOKEN", label: "npm PUBLISH" }, secrets)).toBe("npm");
  });
  it("prefers the key match", () => {
    expect(matchExistingSecret({ name: "GH_TOKEN", label: "NPM publish" }, secrets)).toBe(
      "gh-token",
    );
  });
  it("returns null when nothing matches", () => {
    expect(matchExistingSecret({ name: "OTHER", label: "Other" }, secrets)).toBeNull();
  });
});

const text = { name: "branch", label: "Branch", type: "text" } as const;
const args = (over: Record<string, unknown> = {}) => ({
  title: "Need things",
  reason: "To deploy",
  fields: [text],
  ...over,
});

describe("requestFormArgsSchema", () => {
  it("accepts a minimal request and defaults required to true", () => {
    const r = requestFormArgsSchema.parse(args());
    expect(r.fields[0]?.required).toBe(true);
  });
  it("collapses whitespace in the reason", () => {
    expect(requestFormArgsSchema.parse(args({ reason: "  a \n\n b\t c " })).reason).toBe("a b c");
  });
  it.each([
    ["empty title", args({ title: "" })],
    ["81-char title", args({ title: "x".repeat(81) })],
    ["blank reason", args({ reason: "  \n " })],
    ["501-char reason", args({ reason: "x".repeat(501) })],
    ["no fields", args({ fields: [] })],
    [
      "9 fields",
      args({ fields: Array.from({ length: 9 }, (_, i) => ({ ...text, name: `f${i}` })) }),
    ],
  ])("refuses %s", (_n, v) => {
    expect(requestFormArgsSchema.safeParse(v).success).toBe(false);
  });
  it("accepts 8 fields", () => {
    const fields = Array.from({ length: 8 }, (_, i) => ({ ...text, name: `f${i}` }));
    expect(requestFormArgsSchema.safeParse(args({ fields })).success).toBe(true);
  });
});

describe("formFieldSchema", () => {
  const choice = { name: "env", label: "Env", type: "choice", options: ["a", "b"] };
  const secret = { name: "GH_TOKEN", label: "GitHub token", type: "secret" };
  it.each([
    ["a text field", text],
    ["a choice with a default among its options", { ...choice, default: "b" }],
    ["a secret with for", { ...secret, for: "dev-x1" }],
    [
      "a choice of 20 options",
      { ...choice, options: Array.from({ length: 20 }, (_, i) => `o${i}`) },
    ],
  ])("accepts %s", (_n, v) => {
    expect(formFieldSchema.safeParse(v).success).toBe(true);
  });
  it.each([
    ["a 1-option choice", { ...choice, options: ["a"] }],
    ["a 21-option choice", { ...choice, options: Array.from({ length: 21 }, (_, i) => `o${i}`) }],
    ["a choice with no options", { name: "env", label: "Env", type: "choice" }],
    ["a default not in the options", { ...choice, default: "z" }],
    ["duplicate options", { ...choice, options: ["a", "a"] }],
    ["options on a text field", { ...text, options: ["a", "b"] }],
    ["for on a text field", { ...text, for: "dev-x1" }],
    ["for on a choice field", { ...choice, for: "dev-x1" }],
    ["a reserved secret name", { ...secret, name: "PATH" }],
    ["a factory secret name", { ...secret, name: "ANTHROPIC_API_KEY" }],
    ["a bad env name", { ...secret, name: "gh token" }],
    ["an empty label", { ...text, label: "" }],
  ])("refuses %s", (_n, v) => {
    expect(formFieldSchema.safeParse(v).success).toBe(false);
  });
});

describe("answerBodySchema", () => {
  it.each([
    ["text value", { answers: { a: { value: "x" } } }],
    ["new secret", { answers: { a: { secret: { mode: "new", value: "v" } } } }],
    ["existing secret", { answers: { a: { secret: { mode: "existing", key: "gh-token" } } } }],
    ["skipped", { answers: { a: null } }],
    ["no answers", { answers: {} }],
  ])("accepts %s", (_n, v) => {
    expect(answerBodySchema.safeParse(v).success).toBe(true);
  });
  it.each([
    ["a bare string", { answers: { a: "x" } }],
    ["an unknown mode", { answers: { a: { secret: { mode: "other", value: "v" } } } }],
    ["a new secret with no value", { answers: { a: { secret: { mode: "new" } } } }],
    ["an existing secret with no key", { answers: { a: { secret: { mode: "existing" } } } }],
    ["no answers key", {}],
  ])("refuses %s", (_n, v) => {
    expect(answerBodySchema.safeParse(v).success).toBe(false);
  });
});
