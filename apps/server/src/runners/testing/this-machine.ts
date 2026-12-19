import { THIS_MACHINE_DOCKER, THIS_MACHINE_HOST } from "@brownie/shared";
import { HOST_RUNNERS_OFF } from "../../config.ts";
import { NO_DOCKER_ENGINE, RunnerRegistry } from "../registry.ts";
import { createFakeRunner, type FakeRunner } from "./fake-runner.ts";

/**
 * This machine's two runners as fakes, in a registry with no rows behind it (a test's): This machine (Docker) and This
 * machine (Host), each unavailable when its precondition, read live, is off. `runners` gives the fakes, to drop a
 * connection (`connection.setState`) or read what the isolation was asked.
 */
export function thisMachineTestRunners(
  o: { allowHostRunners?: () => boolean; dockerAnswers?: () => boolean } = {},
): RunnerRegistry & { fakes: { docker: FakeRunner; host: FakeRunner } } {
  const docker = createFakeRunner({ isolation: "docker", name: THIS_MACHINE_DOCKER });
  const host = createFakeRunner({ isolation: "host", name: THIS_MACHINE_HOST });
  const registry = RunnerRegistry.fixed([
    {
      runner: docker,
      unavailable: () => ((o.dockerAnswers?.() ?? true) ? undefined : NO_DOCKER_ENGINE),
    },
    {
      runner: host,
      unavailable: () => ((o.allowHostRunners?.() ?? true) ? undefined : HOST_RUNNERS_OFF),
    },
  ]);
  return Object.assign(registry, { fakes: { docker, host } });
}
