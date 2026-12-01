import { expect, test } from "vitest";
import {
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
    defaultRuntime: "docker",
  });
  expect(factorySettingsValuesSchema.parse({ warmWindowMinutes: 90 })).toEqual({
    warmWindowMinutes: 90,
    memberUpdateDebounceSeconds: 30,
    loopGuardMessages: 10,
    loopGuardWindowMinutes: 10,
    defaultRuntime: "docker",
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

test("factory defaults: runtime is docker, no credential, a bogus runtime reads as docker", () => {
  const v = readFactorySettingsValues({});
  expect(v.defaultRuntime).toBe("docker");
  expect(v).not.toHaveProperty("defaultCredential");
  expect(readFactorySettingsValues({ defaultRuntime: "bogus" }).defaultRuntime).toBe("docker");
  expect(readFactorySettingsValues({ defaultRuntime: "local" }).defaultRuntime).toBe("local");
  expect(
    readFactorySettingsValues({
      defaultModel: "opus",
      defaultEffort: "high",
      defaultCredential: "team",
    }),
  ).toMatchObject({ defaultModel: "opus", defaultEffort: "high", defaultCredential: "team" });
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
