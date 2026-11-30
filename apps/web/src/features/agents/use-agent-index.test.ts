import { expect, test } from "vitest";
import { isRunning } from "./use-agent-index";

test("running: a status with a live process the server restarts (working, waiting, idle, rate-limited)", () => {
  for (const status of ["working", "waiting", "idle", "rate_limited"] as const)
    expect(isRunning({ status })).toBe(true);
  for (const status of ["hibernated", "queued", "errored", "terminated"] as const)
    expect(isRunning({ status })).toBe(false);
});
