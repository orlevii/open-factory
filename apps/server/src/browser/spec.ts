import { createHash } from "node:crypto";
import path from "node:path";
import type { ContainerCreateOptions } from "../runtime/docker/client.ts";
import { SECCOMP_PROFILE, seccompHash } from "./seccomp.ts";

export const BROWSER_NETWORK = "open-factory-browser";
export const browserContainerName = (ref: string) => `open-factory-browser-${ref}`;
export const LABEL_BROWSER_OF = "io.open-factory.browser-of";
export const LABEL_BROWSER_SPEC_HASH = "io.open-factory.browser-spec-hash";
export const LABEL_BROWSER_IMAGE_ID = "io.open-factory.browser-image-id";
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
  const downloads = path.join(i.workdir, "downloads");
  const mounts = [
    { Type: "bind" as const, Source: i.profileDir, Target: "/profile", ReadOnly: false },
    { Type: "bind" as const, Source: i.workdir, Target: i.workdir, ReadOnly: true },
    { Type: "bind" as const, Source: downloads, Target: downloads, ReadOnly: false },
    { Type: "bind" as const, Source: i.runDir, Target: "/run/browser", ReadOnly: true },
  ];
  const portBindings = { [BROWSER_PORT]: [{ HostIp: "127.0.0.1", HostPort: "0" }] };
  // The token changes every start and the proxy password is in proxy.conf: neither is hashed.
  const specHash = createHash("sha256")
    .update(
      JSON.stringify({
        image: i.imageId,
        user: `${i.uid}:${i.gid}`,
        mounts,
        ports: portBindings,
        seccomp: seccompHash,
        proxy: i.proxy ? i.proxy.type : null,
      }),
    )
    .digest("hex");
  const env = [`TZ=${i.tz}`, `LANG=${i.lang}`, "HOME=/tmp/home"];
  if (i.proxy) env.push("BROWSER_PROXY=1");
  return {
    specHash,
    options: {
      name: browserContainerName(i.ref),
      Image: i.imageId,
      User: `${i.uid}:${i.gid}`,
      Env: env,
      ExposedPorts: { [BROWSER_PORT]: {} },
      Labels: {
        [LABEL_BROWSER_OF]: i.agentId,
        [LABEL_BROWSER_SPEC_HASH]: specHash,
        [LABEL_BROWSER_IMAGE_ID]: i.imageId,
      },
      HostConfig: {
        NetworkMode: BROWSER_NETWORK,
        PortBindings: portBindings,
        ShmSize: 1024 ** 3,
        CapDrop: ["ALL"],
        SecurityOpt: ["no-new-privileges", `seccomp=${SECCOMP_PROFILE}`],
        Mounts: mounts,
      },
    },
  };
}
