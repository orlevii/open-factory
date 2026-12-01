import type { HarnessDriver } from "@open-factory/harness";
import { createClaudeAdapter } from "../../harnesses/claude/index.ts";
import { createHarnessRegistry } from "../../harnesses/registry.ts";
import type { HarnessRegistry } from "../../harnesses/types.ts";

/** The real Claude adapter over a fake driver, for tests that build `AgentRuntime` or `AgentRuntimes` by hand. */
export function testHarnesses(
  driver: HarnessDriver,
  bins: { host: string; docker: string } = { host: "claude", docker: "/usr/local/bin/claude" },
): HarnessRegistry {
  return createHarnessRegistry([createClaudeAdapter({ bins, driver, verifyDriver: driver })]);
}
