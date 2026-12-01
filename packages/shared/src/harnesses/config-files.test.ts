import { expect, test } from "vitest";
import { PROFILE_FILES } from "../profiles.ts";
import { HARNESS_CONFIG_FILES, HARNESSES } from "./index.ts";

test("every harness's config file is a profile file", () => {
  for (const f of Object.values(HARNESSES).flatMap((m) => m.configFiles))
    expect(PROFILE_FILES as readonly string[]).toContain(f);
  expect([...HARNESS_CONFIG_FILES].sort()).toEqual(
    [...new Set(Object.values(HARNESSES).flatMap((m) => m.configFiles))].sort(),
  );
});
