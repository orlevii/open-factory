import type { DockerClient } from "../runtime/docker/client.ts";

export type Unsupported = "rootless" | "remote" | "root";

export const UNSUPPORTED_NOTICE =
  "The built-in browser needs Docker on this computer, not rootless or remote, and a factory not running as root.";

/** A local socket: unset, `unix://` or `npipe://`. Anything else (tcp, ssh, ...) is a remote daemon. */
const isLocalDockerHost = (v: string | undefined) =>
  !v || v.startsWith("unix://") || v.startsWith("npipe://");

/** The one rule for where the built-in browser can run (spec §4.5). Root is checked before Docker is asked. */
export async function browserSupport(d: {
  docker: Pick<DockerClient, "info">;
  env: NodeJS.ProcessEnv;
  uid: number;
}): Promise<{ ok: true } | { ok: false; reason: Unsupported }> {
  if (d.uid === 0) return { ok: false, reason: "root" };
  if (!isLocalDockerHost(d.env.DOCKER_HOST)) return { ok: false, reason: "remote" };
  if ((await d.docker.info()).rootless) return { ok: false, reason: "rootless" };
  return { ok: true };
}
