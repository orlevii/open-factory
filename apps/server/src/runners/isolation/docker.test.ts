import { beforeEach, expect, test } from "vitest";
import {
  ContainerManager,
  containerName,
  LABEL_AGENT_ID,
} from "../../runtime/docker/containers.ts";
import { FakeDockerClient, testImageLabels } from "../../runtime/docker/testing/fake-docker.ts";
import { WorkspaceHosts } from "../../runtime/workspace-host.ts";
import { FakeConnection } from "../testing/fake-runner.ts";
import { DockerIsolation } from "./docker.ts";

const log = { debug: () => {}, info: () => {}, warn: () => {}, error: () => {} };
const OWNER = { ownerId: "agent-owner", ownerRef: "p3dh8vcn" };
const SESSION = "agent-session";

let docker: FakeDockerClient;
let hosts: WorkspaceHosts;
let isolation: DockerIsolation;

beforeEach(() => {
  docker = new FakeDockerClient();
  hosts = new WorkspaceHosts();
  const containers = new ContainerManager({
    docker,
    log,
    uid: 1000,
    gid: 1000,
    imageLabels: testImageLabels,
  });
  isolation = new DockerIsolation({
    connection: new FakeConnection({ docker }),
    containers,
    hosts,
    brownieHome: "/nonexistent",
    refOf: async (id) => (id === OWNER.ownerId ? OWNER.ownerRef : undefined),
    transport: { commOf: () => "claude" },
  });
  // The owner's container, running.
  const name = containerName(OWNER.ownerRef);
  docker.containers.set(name, {
    id: "c-owner",
    name,
    running: true,
    labels: { [LABEL_AGENT_ID]: OWNER.ownerId },
    opts: {},
  });
});

const running = () => docker.containers.get(containerName(OWNER.ownerRef))?.running;

test("a Docker stop leaves the container while another process of the workspace runs", async () => {
  hosts.acquire(OWNER.ownerId, OWNER.ownerId);
  hosts.acquire(OWNER.ownerId, SESSION);
  expect(await isolation.stop(OWNER, SESSION)).toBeUndefined();
  expect(running()).toBe(true);
  expect(docker.ops()).not.toContain("stop");
});

test("a Docker stop stops the owner's container when the last process leaves", async () => {
  hosts.acquire(OWNER.ownerId, OWNER.ownerId);
  hosts.acquire(OWNER.ownerId, SESSION);
  await isolation.stop(OWNER, SESSION);
  expect(await isolation.stop(OWNER, OWNER.ownerId)).toEqual({ container: "stopped" });
  expect(running()).toBe(false);
  // Stopped, never removed: the home and the container are kept for the next start.
  expect(docker.containers.has(containerName(OWNER.ownerRef))).toBe(true);
});

test("a Docker stop is undefined when the owner's container already stopped, and a Docker error throws", async () => {
  hosts.acquire(OWNER.ownerId, OWNER.ownerId);
  docker.stopError = new Error("daemon hung");
  await expect(isolation.stop(OWNER, OWNER.ownerId)).rejects.toThrow("daemon hung");
  docker.stopError = undefined;
  docker.exit("c-owner");
  expect(await isolation.stop(OWNER, OWNER.ownerId)).toBeUndefined();
});

test("list names this server's known workloads; remove force-removes the owner's container", async () => {
  docker.containers.set("brownie-stranger", {
    id: "c-stranger",
    name: "brownie-stranger",
    running: true,
    labels: { [LABEL_AGENT_ID]: "agent-unknown" },
    opts: {},
  });
  expect(await isolation.list()).toEqual([{ ...OWNER, running: true, complete: true }]);
  await isolation.remove(OWNER);
  expect(docker.containers.has(containerName(OWNER.ownerRef))).toBe(false);
  expect(docker.containers.has("brownie-stranger")).toBe(true);
});
