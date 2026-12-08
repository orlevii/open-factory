import type { SysboxSupport } from "@open-factory/shared";
import type { DockerClient } from "./client.ts";

/** The OCI runtime Docker inside runs an agent under (Sysbox's own runtime name). */
export const DOCKER_INSIDE_RUNTIME = "sysbox-runc";

/** How long a reading holds before the daemon is asked again. */
const TTL_MS = 60_000;

/** The last reading per daemon client, so each app (and each test's fake) keeps its own. */
const cache = new WeakMap<object, { at: number; value: SysboxSupport }>();

/**
 * Whether this host's Docker daemon lists the Sysbox runtime (spec §4, §6). `unknown` when the daemon can't be asked.
 * A present or absent reading is cached for 60 s (`unknown` never is); `fresh` skips the cache (a start decides on a fresh reading). `now` is the clock.
 */
export async function sysboxSupport(
  d: { docker: Pick<DockerClient, "info"> },
  o: { fresh?: boolean; now?: () => number } = {},
): Promise<SysboxSupport> {
  const now = o.now ?? Date.now;
  const hit = cache.get(d.docker);
  if (!o.fresh && hit && now() - hit.at < TTL_MS) return hit.value;
  const value: SysboxSupport = await d.docker.info().then(
    (info) => (info.runtimes.includes(DOCKER_INSIDE_RUNTIME) ? "present" : "absent"),
    () => "unknown",
  );
  // Only a daemon's answer is cached: an `unknown` (the daemon couldn't be asked) is asked again on the next read.
  if (value !== "unknown") cache.set(d.docker, { at: now(), value });
  return value;
}
