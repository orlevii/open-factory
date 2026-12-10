import type { DriverLog } from "../process-support.ts";
import type { TransportFactory } from "../transport/types.ts";
import type { HarnessDriver } from "../types.ts";
import { buildClaudeArgs } from "./args.ts";
import { ClaudeProcess } from "./process.ts";

export function createClaudeDriver(o: {
  log?: DriverLog;
  transports: { local: TransportFactory; docker?: TransportFactory };
}): HarnessDriver {
  return {
    start(spec, opts) {
      const factory = o.transports[spec.runtime];
      if (!factory) throw new Error(`No ${spec.runtime} transport configured`);
      const fork = opts.fork;
      if (fork && !("snapshotId" in fork))
        throw new Error("Claude Code forks from a snapshot, not a Codex thread");
      const argOpts = fork
        ? { resumeSessionId: fork.snapshotId, fork: true as const }
        : opts.resumeSessionId
          ? { resumeSessionId: opts.resumeSessionId }
          : {};
      return new ClaudeProcess(spec, argOpts, factory(spec, buildClaudeArgs(spec, argOpts)), o.log);
    },
  };
}
