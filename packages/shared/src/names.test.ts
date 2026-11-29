import { expect, test } from "vitest";
import { isReservedSecretName } from "./env-names.ts";
import * as names from "./names.ts";
import { nameSchema } from "./names.ts";

test("names and secret names", () => {
  expect(nameSchema.safeParse("app").success).toBe(true);
  expect(nameSchema.safeParse("x").success).toBe(false);
  expect("secretNameSchema" in names).toBe(false);
  expect("SECRET_NAME_PATTERN" in names).toBe(false);
  expect(isReservedSecretName("TMPDIR")).toBe(true);
  expect(isReservedSecretName("OPEN_FACTORY_AGENT_TOKEN")).toBe(true);
  expect(isReservedSecretName("GH_TOKEN")).toBe(false);
});
