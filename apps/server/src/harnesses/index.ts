import {
  createClaudeDriver,
  type DriverLog,
  type HarnessDriver,
  localTransport,
  type TransportFactory,
} from "@open-factory/harness";
import type { HarnessId } from "@open-factory/shared";
import { createClaudeAdapter } from "./claude/index.ts";
import { createCodexAdapter } from "./codex/adapter.ts";
import { createHarnessRegistry } from "./registry.ts";
import type { HarnessOverrides, HarnessRegistry, ImageLabels } from "./types.ts";

/**
 * The registry of every harness the factory knows, built once in `app.ts`. `overrides` are a test's fakes, merged over
 * the real adapters. A replaced driver also runs the credential check, as the single injected driver did before.
 */
export function buildHarnessRegistry(o: {
  bins: Record<HarnessId, { host: string; docker: string }>;
  log?: DriverLog;
  /** `<FACTORY_HOME>/state`: where a file-delivered credential lives (Codex's key, spec §8.1). */
  stateDir: string;
  /** The Docker transport (the exec transport over the one ContainerManager). */
  dockerTransport: TransportFactory;
  serverEnv?: NodeJS.ProcessEnv;
  /** What the boot probe checks the image with. */
  image: { docker: ImageLabels; ref: string };
  overrides?: HarnessOverrides;
}): HarnessRegistry {
  const claudeDriver: HarnessDriver = createClaudeDriver({
    ...(o.log ? { log: o.log } : {}),
    transports: { local: localTransport, docker: o.dockerTransport },
  });
  const claude = createClaudeAdapter({
    bins: o.bins.claude,
    driver: claudeDriver,
    verifyDriver:
      o.overrides?.claude?.driver ?? createClaudeDriver({ transports: { local: localTransport } }),
    ...(o.serverEnv ? { serverEnv: o.serverEnv } : {}),
  });
  const codex = createCodexAdapter({
    bins: o.bins.codex,
    stateDir: o.stateDir,
    dockerTransport: o.dockerTransport,
    ...(o.log ? { log: o.log } : {}),
  });
  return createHarnessRegistry([claude, codex], o.overrides, {
    docker: o.image.docker,
    image: o.image.ref,
  });
}
