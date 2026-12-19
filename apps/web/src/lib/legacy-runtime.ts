import { THIS_MACHINE_DOCKER, THIS_MACHINE_HOST } from "@brownie/shared";

// TASK5: delete. The old `runtime` read from a runner name, for the callers that still compare "local" and "docker"
// until they read the runner's capabilities. Only this machine's two runners exist before SSH runners, so the name
// settles the isolation. Undefined for any other value.
export function runtimeOfRunner(runner: unknown): "local" | "docker" | undefined {
  if (runner === THIS_MACHINE_HOST) return "local";
  if (runner === THIS_MACHINE_DOCKER) return "docker";
  return undefined;
}

// TASK5: delete. The runner a body's old `runtime` pick names.
export const runnerOfRuntime = (runtime: "local" | "docker"): string =>
  runtime === "local" ? THIS_MACHINE_HOST : THIS_MACHINE_DOCKER;
