import {
  createClaudeDriver,
  type DriverLog,
  type HarnessDriver,
  localTransport,
  type TransportFactory,
} from "@open-factory/harness";
import type { HarnessId } from "@open-factory/shared";
import { createClaudeAdapter } from "./claude/index.ts";
import { createHarnessRegistry } from "./registry.ts";
import type { HarnessOverrides, HarnessRegistry } from "./types.ts";

/**
 * The registry of every harness the factory knows, built once in `app.ts`. `overrides` are a test's fakes, merged over
 * the real adapters. A replaced driver also runs the credential check, as the single injected driver did before.
 */
export function buildHarnessRegistry(o: {
  bins: Record<HarnessId, { host: string; docker: string }>;
  log?: DriverLog;
  /** The Docker transport (the exec transport over the one ContainerManager). */
  dockerTransport: TransportFactory;
  serverEnv?: NodeJS.ProcessEnv;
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
  return createHarnessRegistry([claude], o.overrides);
}
