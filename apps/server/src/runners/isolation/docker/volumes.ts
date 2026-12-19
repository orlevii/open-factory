import type { DockerClient } from "../../../runtime/docker/client.ts";
import { withTimeout } from "../../../with-timeout.ts";
import { LABEL_SERVER, LABEL_WORKLOAD_OF, type WorkloadNames } from "./container-spec.ts";

/** A measure that takes longer than this is reported as not measured (T-11 spec §6.6). */
export const USAGE_BUDGET_MS = 1000;

export type VolumeUsage = { bytes: number } | { bytes: null } | null;

/**
 * The workload's volumes (spec §8.1): the home at `/home/agent` and the downloads, plus the Docker data when Docker
 * inside is on. Each is labelled with the server and the owner. Creating an existing one keeps it, contents and all,
 * so a hibernated agent wakes to its home.
 */
export async function ensureVolumes(
  docker: DockerClient,
  i: { names: WorkloadNames; serverId: string; ownerId: string; dockerInside: boolean },
): Promise<void> {
  const labels = { [LABEL_SERVER]: i.serverId, [LABEL_WORKLOAD_OF]: i.ownerId };
  await docker.volumeCreate(i.names.home, labels);
  await docker.volumeCreate(i.names.downloads, labels);
  if (i.dockerInside) await docker.volumeCreate(i.names.docker, labels);
}

/** Deletes the workload's volumes, a missing one included (terminate and move, spec §8.1). */
export async function removeVolumes(docker: DockerClient, names: WorkloadNames): Promise<void> {
  for (const v of [names.home, names.downloads, names.docker]) await docker.volumeRemove(v);
}

/**
 * The bytes a workload's volume holds, from the daemon's disk usage (spec §8.1: measured through the Docker API, no
 * helper container). Null when there is no such volume; `bytes: null` when it wasn't measured within the budget or the
 * daemon failed.
 */
export async function volumeUsage(
  docker: DockerClient,
  name: string,
  log: { warn: (o: object, msg: string) => void },
): Promise<VolumeUsage> {
  try {
    if (!(await docker.volumeInspect(name))) return null;
    const sizes = await withTimeout(docker.volumeSizes(), USAGE_BUDGET_MS, "measuring timed out");
    const bytes = sizes.get(name);
    return { bytes: bytes ?? null };
  } catch (err) {
    log.warn({ err, volume: name }, "measuring a volume failed");
    return { bytes: null };
  }
}
