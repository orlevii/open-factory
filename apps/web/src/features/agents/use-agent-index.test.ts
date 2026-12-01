import { expect, test } from "vitest";
import { isRunning } from "./use-agent-index";

test("running: a status with a live process the server restarts (working, idle, rate-limited)", () => {
  for (const status of ["working", "idle", "rate_limited"] as const)
    expect(isRunning({ status })).toBe(true);
  for (const status of ["hibernated", "queued", "errored", "terminated"] as const)
    expect(isRunning({ status })).toBe(false);
});
