import type { Mount } from "@open-factory/harness";
import { expect, test } from "vitest";
import { CLI_BUNDLE_TARGET } from "../../workspace/mounts.ts";
import { containerSpec, specHash } from "./spec-hash.ts";

const DATA = "/home/u/factory/state/agents/p3dh8vcn/docker";
const mounts: Mount[] = [
  { source: "/w", target: "/w", readOnly: false },
  { source: "/b", target: CLI_BUNDLE_TARGET, readOnly: true },
];
const base = { imageId: "sha256:img1", mounts, uid: 501, gid: 20, toolsDir: "/t" };

test("off: the create options equal today's (hash unchanged for an agent without docker)", () => {
  expect(containerSpec({ ...base, dockerInside: "off" })).toEqual(containerSpec(base));
  expect(specHash({ ...base, dockerInside: "off" })).toBe(specHash(base));
  // The pin from containers.test.ts: an agent without Docker inside keeps its hash.
  expect(specHash({ ...base, dockerInside: "off" })).toBe(
    "0d4d4d68db2c92f7f3d6790fa76401d168804507ec3f1d79f0fe5db4a6c9415d",
  );
});

test.each(["off", "on", "unavailable:no_sysbox", "unavailable:unknown"] as const)(
  "%s: the tools folder is bound read-write on /opt/factory/tools and is part of the hash",
  (dockerInside) => {
    const inputs = { ...base, dockerInside, dockerDataDir: DATA };
    expect(containerSpec(inputs).HostConfig?.Mounts).toContainEqual({
      Type: "bind",
      Source: "/t",
      Target: "/opt/factory/tools",
      ReadOnly: false,
    });
    expect(specHash({ ...inputs, toolsDir: "/t2" })).not.toBe(specHash(inputs));
  },
);

test("on: Runtime sysbox-runc, the data bind on /var/lib/docker, DOCKER_INSIDE=1", () => {
  const spec = containerSpec({ ...base, dockerInside: "on", dockerDataDir: DATA });
  expect(spec.HostConfig?.Runtime).toBe("sysbox-runc");
  expect(spec.Env).toEqual(["HOST_UID=501", "HOST_GID=20", "DOCKER_INSIDE=1"]);
  expect(spec.HostConfig?.Mounts).toContainEqual({
    Type: "bind",
    Source: DATA,
    Target: "/var/lib/docker",
    ReadOnly: false,
  });
  // The agent's own mounts are still there, the data bind is the only addition.
  expect(spec.HostConfig?.Mounts).toHaveLength(4);
  expect(spec.HostConfig?.Privileged).toBeUndefined();
});

test("on: the spec hash covers the runtime, the bind and the env", () => {
  const h = specHash({ ...base, dockerInside: "on", dockerDataDir: DATA });
  expect(h).not.toBe(specHash(base));
  expect(specHash({ ...base, dockerInside: "on", dockerDataDir: DATA })).toBe(h);
  expect(specHash({ ...base, dockerInside: "on", dockerDataDir: `${DATA}2` })).not.toBe(h);
});

test("on needs its data folder", () => {
  expect(() => containerSpec({ ...base, dockerInside: "on" })).toThrow(/data folder/);
});

const unavailableCase = (reason: "no_sysbox" | "unknown") => {
  const mode = `unavailable:${reason}` as const;
  const spec = containerSpec({ ...base, dockerInside: mode });
  expect(spec.HostConfig?.Runtime).toBeUndefined();
  expect(spec.Env).toEqual(["HOST_UID=501", "HOST_GID=20", `DOCKER_INSIDE=unavailable:${reason}`]);
  expect(spec.HostConfig?.Mounts?.map((m) => m.Target)).not.toContain("/var/lib/docker");
  expect(spec.HostConfig?.Mounts).toHaveLength(3);
  expect(spec.HostConfig?.Privileged).toBeUndefined();
  expect(JSON.stringify(spec)).not.toContain("docker.sock");
};

test("unavailable:no_sysbox: no runtime and no bind, DOCKER_INSIDE=unavailable:no_sysbox, never Privileged", () => {
  unavailableCase("no_sysbox");
});

test("unavailable:unknown: no runtime and no bind, DOCKER_INSIDE=unavailable:unknown, never Privileged", () => {
  unavailableCase("unknown");
});

test("the four modes hash differently, the two unavailable reasons too", () => {
  const hashes = [
    specHash({ ...base, dockerInside: "off" }),
    specHash({ ...base, dockerInside: "on", dockerDataDir: DATA }),
    specHash({ ...base, dockerInside: "unavailable:no_sysbox" }),
    specHash({ ...base, dockerInside: "unavailable:unknown" }),
  ];
  expect(new Set(hashes).size).toBe(4);
});
