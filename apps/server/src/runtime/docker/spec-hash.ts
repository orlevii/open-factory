import { createHash } from "node:crypto";
import type { Mount } from "@open-factory/harness";
import type { ContainerCreateOptions } from "./client.ts";
import { DOCKER_INSIDE_RUNTIME } from "./sysbox.ts";

export const EXTRA_HOSTS = ["host.docker.internal:host-gateway"];
export const SECURITY_OPT = ["no-new-privileges:true"];
export const TMPFS: Record<string, string> = { "/run/open-factory": "" };
/** Where the inner Docker keeps its state (T-11 spec §6.5); the data folder is mounted here when Docker inside is on. */
export const DOCKER_DATA_TARGET = "/var/lib/docker";
/** Where the agent's tools folder is mounted (T-12): mise keeps its installs and caches here. */
export const TOOLS_TARGET = "/opt/factory/tools";

/**
 * A container's Docker inside mode (T-11 spec §6.7): `on` runs under Sysbox with the data folder; `unavailable:*` runs
 * the default runtime with no data folder, and says why in `DOCKER_INSIDE`; `off` is an agent without Docker inside
 * (today's spec, today's hash).
 */
export type DockerInsideMode = "off" | "on" | "unavailable:no_sysbox" | "unavailable:unknown";

export interface SpecInputs {
  imageId: string;
  mounts: Mount[];
  uid: number;
  gid: number;
  /** The factory-owned tools folder, bound read-write at `TOOLS_TARGET` in every mode. */
  toolsDir: string;
  /** Absent is `off`. */
  dockerInside?: DockerInsideMode;
  /** The factory-owned data folder; required by `on` and bound read-write at `DOCKER_DATA_TARGET`. */
  dockerDataDir?: string;
}

/**
 * Everything in a container's create options that decides what runs and how (spec §11.1): the image by id, `Env`
 * (`HOST_UID`/`HOST_GID` only) and the hardened `HostConfig` with the bind mounts sorted by target. `createOptions`
 * adds only the name and the labels (identity, not behaviour), so the spec hash, taken over this object, changes
 * whenever any option a container runs with changes.
 */
export function containerSpec(i: SpecInputs): ContainerCreateOptions {
  const mode = i.dockerInside ?? "off";
  if (mode === "on" && !i.dockerDataDir)
    throw new Error("Docker inside is on without its data folder");
  const mounts = [
    ...i.mounts.map((m) => ({
      Type: "bind" as const,
      Source: m.source,
      Target: m.target,
      ReadOnly: m.readOnly,
    })),
    { Type: "bind" as const, Source: i.toolsDir, Target: TOOLS_TARGET, ReadOnly: false },
    ...(mode === "on"
      ? [
          {
            Type: "bind" as const,
            Source: i.dockerDataDir as string,
            Target: DOCKER_DATA_TARGET,
            ReadOnly: false,
          },
        ]
      : []),
  ].sort((a, b) =>
    a.Target !== b.Target ? (a.Target < b.Target ? -1 : 1) : a.Source < b.Source ? -1 : 1,
  );
  return {
    Image: i.imageId,
    Env: [
      `HOST_UID=${i.uid}`,
      `HOST_GID=${i.gid}`,
      ...(mode === "on" ? ["DOCKER_INSIDE=1"] : mode === "off" ? [] : [`DOCKER_INSIDE=${mode}`]),
    ],
    HostConfig: {
      ...(mode === "on" ? { Runtime: DOCKER_INSIDE_RUNTIME } : {}),
      Mounts: mounts,
      Tmpfs: { ...TMPFS },
      ExtraHosts: [...EXTRA_HOSTS],
      SecurityOpt: [...SECURITY_OPT],
    },
  };
}

/** JSON with object keys sorted at every level, so the hash doesn't depend on key order. */
export function stableJson(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(stableJson).join(",")}]`;
  if (v && typeof v === "object") {
    const o = v as Record<string, unknown>;
    const keys = Object.keys(o)
      .filter((k) => o[k] !== undefined)
      .sort();
    return `{${keys.map((k) => `${JSON.stringify(k)}:${stableJson(o[k])}`).join(",")}}`;
  }
  return JSON.stringify(v);
}

/**
 * Spec §11.2: sha256 over the create options derived from the image id, the mounts and HOST_UID/HOST_GID (and so
 * also the extra hosts, the security options and the tmpfs). Only these inputs are read, so
 * nothing else a caller passes (secrets, the credential, a handle) can re-create a container.
 */
export function specHash(i: SpecInputs): string {
  const spec = containerSpec(i);
  return createHash("sha256").update(stableJson(spec)).digest("hex");
}
