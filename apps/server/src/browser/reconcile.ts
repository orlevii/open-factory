import type { DockerClient } from "../runtime/docker/client.ts";
import type { BrowserManager } from "./manager.ts";
import { LABEL_BROWSER_OF } from "./spec.ts";

type ReconcileLog = {
  info(obj: object, msg: string): void;
  warn(obj: object, msg: string): void;
};

const codeOf = (err: unknown): string => {
  const code = (err as { code?: unknown } | null)?.code;
  return typeof code === "string" || typeof code === "number" ? String(code) : "failed";
};

/**
 * Boot reconcile (spec §4.6), for every container labelled `browser-of`, after the takeover reconcile and before any
 * agent wakes:
 * - the agent unknown, terminated or archived, or its Browser setting off: graceful close (if running), then remove.
 *   The profile is never deleted here (only `deleteWorkspace` does);
 * - an open handoff request: left running; the controller reattaches lazily (`ensureAwake` or a watcher's
 *   `attachIfRunning`);
 * - otherwise (every agent is hibernated at boot): graceful close, then stopped.
 *
 * Agents are reconciled in parallel; one agent's failure is logged and never stops the others or the boot. Unreachable
 * Docker is logged too: a factory without Docker has no browsers.
 */
export async function reconcileBrowsers(d: {
  docker: DockerClient;
  manager: BrowserManager;
  agents: {
    stateOf(agentId: string): Promise<"live" | "ended" | "unknown">;
    browserOn(agentId: string): Promise<boolean>;
    requestOpen(agentId: string): Promise<boolean>;
  };
  log?: ReconcileLog;
}): Promise<void> {
  let ids: string[];
  try {
    const listed = await d.docker.listByLabel(LABEL_BROWSER_OF);
    // A container with an empty label is no agent's: never closed or removed (spec §4.1).
    ids = [...new Set(listed.flatMap((c) => c.labels[LABEL_BROWSER_OF] || []))];
  } catch (err) {
    d.log?.info(
      { code: codeOf(err) },
      "Docker isn't reachable; browser containers were not checked",
    );
    return;
  }
  await Promise.all(
    ids.map(async (agentId) => {
      try {
        const state = await d.agents.stateOf(agentId);
        if (state !== "live" || !(await d.agents.browserOn(agentId))) {
          await d.manager.remove(agentId, "boot");
          return;
        }
        if (await d.agents.requestOpen(agentId)) return;
        await d.manager.sleep(agentId, "boot");
      } catch (err) {
        d.log?.warn({ agent: agentId, code: codeOf(err) }, "reconciling a browser at boot failed");
      }
    }),
  );
}

/**
 * The clean shutdown (spec §4.6), after the agents hibernate: every awake browser is closed gracefully, in parallel,
 * except one with an open handoff request, which stays running across the restart (D-T5).
 */
export async function closeBrowsersForShutdown(
  manager: BrowserManager,
  requestOpen: (id: string) => boolean,
): Promise<void> {
  await Promise.allSettled(
    manager
      .active()
      .filter((id) => !requestOpen(id))
      .map((id) => manager.sleep(id, "shutdown")),
  );
}
