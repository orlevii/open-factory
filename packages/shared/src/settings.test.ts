import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { HARNESSES } from "./harnesses/index.ts";
import {
  createCredentialBodySchema,
  createSecretBodySchema,
  factorySettingsValuesSchema,
  patchFactorySettingsSchema,
  patchSecretBodySchema,
  readFactorySettingsValues,
  replaceSecretValueBodySchema,
  secretKeyParamsSchema,
  secretSummarySchema,
} from "./settings.ts";

test("a patch outside a bound or of the wrong type is refused with the range sentence", () => {
  for (const bad of [
    { warmWindowMinutes: 0 },
    { warmWindowMinutes: 1441 },
    { warmWindowMinutes: 1.5 },
    { memberUpdateDebounceSeconds: -1 },
    { memberUpdateDebounceSeconds: 86_401 },
    { memberUpdateDebounceSeconds: "5" },
  ]) {
    const r = patchFactorySettingsSchema.safeParse(bad);
    expect(r.success).toBe(false);
    expect(r.error?.issues[0]?.message).toMatch(/^Enter a whole number from \d+ to \d+\.$/);
  }
});

test("a patch is partial and strict: a debounce of 0 is valid, allowLocalRuntime and unknown keys are not", () => {
  expect(patchFactorySettingsSchema.safeParse({ memberUpdateDebounceSeconds: 0 }).success).toBe(
    true,
  );
  expect(patchFactorySettingsSchema.safeParse({}).success).toBe(true);
  expect(patchFactorySettingsSchema.safeParse({ allowLocalRuntime: true }).success).toBe(false);
  expect(patchFactorySettingsSchema.safeParse({ nope: 2 }).success).toBe(false);
});

test("stored values read with a default for every missing key", () => {
  expect(factorySettingsValuesSchema.parse({})).toEqual({
    warmWindowMinutes: 70,
    memberUpdateDebounceSeconds: 30,
    loopGuardMessages: 10,
    loopGuardWindowMinutes: 10,
  });
  expect(factorySettingsValuesSchema.parse({ warmWindowMinutes: 90 })).toEqual({
    warmWindowMinutes: 90,
    memberUpdateDebounceSeconds: 30,
    loopGuardMessages: 10,
    loopGuardWindowMinutes: 10,
  });
});

test("patchFactorySettingsSchema bounds the loop guard fields", () => {
  const message = (body: object) =>
    patchFactorySettingsSchema.safeParse(body).error?.issues[0]?.message;
  for (const limit of [1, 1001]) {
    expect(message({ loopGuardMessages: limit })).toBe("Enter a whole number from 2 to 1000.");
  }
  for (const limit of [2, 1000]) {
    expect(patchFactorySettingsSchema.safeParse({ loopGuardMessages: limit }).success).toBe(true);
  }
  for (const window of [0, 1441]) {
    expect(message({ loopGuardWindowMinutes: window })).toBe(
      "Enter a whole number from 1 to 1440.",
    );
  }
  for (const window of [1, 1440]) {
    expect(patchFactorySettingsSchema.safeParse({ loopGuardWindowMinutes: window }).success).toBe(
      true,
    );
  }
});

test("an unknown stored key is ignored", () => {
  expect(
    readFactorySettingsValues({
      warmWindowMinutes: 90,
      bogus: "x",
    }),
  ).toEqual({
    warmWindowMinutes: 90,
    memberUpdateDebounceSeconds: 30,
    loopGuardMessages: 10,
    loopGuardWindowMinutes: 10,
  });
});

test("a secret patch takes only a display name; a key in the body is an unknown field", () => {
  expect(patchSecretBodySchema.safeParse({ displayName: " Token " })).toMatchObject({
    success: true,
    data: { displayName: "Token" },
  });
  const r = patchSecretBodySchema.safeParse({ displayName: "x", key: "y" });
  expect(r.success).toBe(false);
  expect(r.error?.issues.map((i) => i.message)).toEqual(["Unknown field."]);
  expect(patchSecretBodySchema.safeParse({ displayName: "  " }).success).toBe(false);
  expect(patchSecretBodySchema.safeParse({ displayName: "a".repeat(81) }).success).toBe(false);
});

// A display name reaches an org action's subject and effect sentence: a bidi control could reorder "… to @dev".
test.each([
  ["a right-to-left override", "GitHub ‮token"],
  ["a bidi isolate", "GitHub ⁦token⁩"],
  ["a direction mark", "GitHub‏ token"],
  ["a bell", "GitHub\u0007 token"],
  ["a line break", "GitHub\ntoken"],
  ["a C1 control", "GitHub\u009B token"],
])("a secret's display name with %s is refused, on create and on rename", (_, displayName) => {
  expect(patchSecretBodySchema.safeParse({ displayName }).success).toBe(false);
  const ok = { key: "gh-token", displayName, value: "v" };
  expect(createSecretBodySchema.safeParse(ok).success).toBe(false);
});

test("a secret's display name may be any other text, in any script", () => {
  for (const displayName of ["GitHub token", "מפתח GitHub", "Ключ API", "Token 🔑"])
    expect(patchSecretBodySchema.safeParse({ displayName }).success).toBe(true);
});

test("a secret is created with a lowercase slug key, a display name and a value", () => {
  const ok = { key: "gh-token", displayName: "GitHub token", value: "v" };
  expect(createSecretBodySchema.safeParse(ok).success).toBe(true);
  for (const key of ["GH_TOKEN", "x", "a-", "a".repeat(41)]) {
    const r = createSecretBodySchema.safeParse({ ...ok, key });
    expect(r.error?.issues.map((i) => i.message)).toEqual(["Use lowercase letters, digits, -."]);
  }
  expect(createSecretBodySchema.safeParse({ ...ok, value: "a".repeat(64 * 1024) }).success).toBe(
    true,
  );
  expect(createSecretBodySchema.safeParse({ ...ok, value: "" }).error?.issues[0]?.message).toBe(
    "Enter a value.",
  );
  expect(
    createSecretBodySchema.safeParse({ ...ok, value: "a".repeat(64 * 1024 + 1) }).success,
  ).toBe(false);
  expect(createSecretBodySchema.safeParse({ ...ok, extra: 1 }).success).toBe(false);
  expect(replaceSecretValueBodySchema.safeParse({ value: "x" }).success).toBe(true);
  expect(secretKeyParamsSchema.safeParse({ key: "gh-token" }).success).toBe(true);
  expect(secretKeyParamsSchema.safeParse({ key: "GH_TOKEN" }).success).toBe(false);
});

test("a secret summary carries its key, display name and who uses it", () => {
  expect(
    secretSummarySchema.safeParse({
      key: "gh-token",
      displayName: "GitHub token",
      updatedAt: "t",
      usedBy: { kits: [], profiles: ["dev"], agents: [{ handle: "a1", archived: false }] },
    }).success,
  ).toBe(true);
});

describe("a credential kind is checked against its harness", () => {
  const claude = HARNESSES.claude;
  // Narrow the harness for these tests only; restored even when an assertion fails.
  beforeEach(() => {
    HARNESSES.claude = { ...claude, credentialKinds: ["api_key"] };
  });
  afterEach(() => {
    HARNESSES.claude = claude;
  });

  test("a kind the harness lacks is refused as an issue on kind, with the refine's message", () => {
    const r = createCredentialBodySchema.safeParse({
      name: "work",
      harness: "claude",
      kind: "oauth_token",
      value: "x",
    });
    expect(r.success).toBe(false);
    expect(r.error?.issues).toEqual([
      expect.objectContaining({
        path: ["kind"],
        message: "Claude Code has no oauth_token credentials.",
      }),
    ]);
  });

  test("a kind the harness has still parses", () => {
    expect(
      createCredentialBodySchema.safeParse({
        name: "work",
        harness: "claude",
        kind: "api_key",
        value: "x",
      }).success,
    ).toBe(true);
  });
});
