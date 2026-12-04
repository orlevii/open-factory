import { createHash } from "node:crypto";
import path from "node:path";
import type { ContainerCreateOptions } from "../runtime/docker/client.ts";
import { LABEL_IMAGE_ID, LABEL_SPEC_HASH } from "../runtime/docker/containers.ts";
import { stableJson } from "../runtime/docker/spec-hash.ts";
import { SECCOMP_PROFILE, seccompHash } from "./seccomp.ts";

export const BROWSER_NETWORK = "open-factory-browser";
export const browserContainerName = (ref: string) => `open-factory-browser-${ref}`;
export const LABEL_BROWSER_OF = "io.open-factory.browser-of";
/** The forwarder's port inside the container. */
export const BROWSER_PORT = "9410/tcp";

/** The browser container (spec §4.4). Labels never include the agent-id label, so agent reconcile ignores it. */
export function browserCreateOptions(i: {
  ref: string;
  agentId: string;
  imageId: string;
  workdir: string;
  profileDir: string;
  runDir: string;
  uid: number;
  gid: number;
  tz: string;
  lang: string;
  proxy?: { type: "http" | "socks5" };
}): { options: ContainerCreateOptions; specHash: string } {
  const user = `${i.uid}:${i.gid}`;
  const downloads = path.join(i.workdir, "downloads");
  const mounts = [
    { Type: "bind" as const, Source: i.profileDir, Target: "/profile", ReadOnly: false },
    { Type: "bind" as const, Source: i.workdir, Target: i.workdir, ReadOnly: true },
    { Type: "bind" as const, Source: downloads, Target: downloads, ReadOnly: false },
    { Type: "bind" as const, Source: i.runDir, Target: "/run/browser", ReadOnly: true },
  ];
  const portBindings = { [BROWSER_PORT]: [{ HostIp: "127.0.0.1", HostPort: "0" }] };
  const env = [`TZ=${i.tz}`, `LANG=${i.lang}`, "HOME=/tmp/home"];
  if (i.proxy) env.push("BROWSER_PROXY=1");
  const spec = {
    Image: i.imageId,
    User: user,
    Env: env,
    ExposedPorts: { [BROWSER_PORT]: {} },
    HostConfig: {
      NetworkMode: BROWSER_NETWORK,
      PortBindings: portBindings,
      ShmSize: 1024 ** 3,
      CapDrop: ["ALL"],
      SecurityOpt: ["no-new-privileges", `seccomp=${SECCOMP_PROFILE}`],
      Mounts: mounts,
    },
  } satisfies ContainerCreateOptions;
  // Every option the container runs with (the name and labels are identity), the seccomp profile and the proxy type.
  // The token changes every start and the proxy password is in proxy.conf: neither is hashed.
  const specHash = createHash("sha256")
    .update(stableJson({ spec, seccomp: seccompHash, proxy: i.proxy ? i.proxy.type : null }))
    .digest("hex");
  return {
    specHash,
    options: {
      name: browserContainerName(i.ref),
      ...spec,
      Labels: {
        [LABEL_BROWSER_OF]: i.agentId,
        [LABEL_SPEC_HASH]: specHash,
        [LABEL_IMAGE_ID]: i.imageId,
      },
    },
  };
}
