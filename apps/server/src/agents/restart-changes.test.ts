import { expect, test } from "vitest";
import { restartRuntimeAllowed } from "./restart-changes.ts";

test("restartRuntimeAllowed: only a local runtime of record needs the local gate; unknown fails closed at the start", () => {
  expect(restartRuntimeAllowed("local", false)).toBe(false);
  expect(restartRuntimeAllowed("local", true)).toBe(true);
  expect(restartRuntimeAllowed("docker", false)).toBe(true);
  expect(restartRuntimeAllowed("unknown", false)).toBe(true);
});
