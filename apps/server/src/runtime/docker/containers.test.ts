import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  realpathSync,
  renameSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";
import type { Mount } from "@open-factory/harness";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { AgentStartError } from "../../agents/errors.ts";
import {
  CLI_BUNDLE_TARGET,
  type MountCheckContext,
  MountRefusedError,
} from "../../workspace/mounts.ts";
import type { ContainerCreateOptions } from "./client.ts";
import {
  ContainerManager,
  containerName,
  createOptions,
  DOCKER_ENGINE_LABEL,
  DOCKER_FAILED_MARKER,
  specHash,
} from "./containers.ts";
import { FakeDockerClient, testImageLabels } from "./testing/fake-docker.ts";

const log = { debug: () => {}, info: () => {}, warn: () => {}, error: () => {} };
const tmp = (p: string) => realpathSync(mkdtempSync(path.join(os.tmpdir(), p)));

const AGENT = "0123456789abcdef-agent";
const IMAGE = "open-factory-base:dev";
let ctx: MountCheckContext;
const tools = () => path.join(ctx.factoryHome, "state", "agents", "p3dh8vcn", "tools");
let mounts: Mount[];
let docker: FakeDockerClient;
let mgr: ContainerManager;

beforeEach(() => {
  const factoryHome = tmp("of-t23-home-");
  const workdir = path.join(factoryHome, "agents", "lead");
  mkdirSync(workdir, { recursive: true });
  const cliBundle = path.join(tmp("of-t23-cli-"), "open-factory.js");
  writeFileSync(cliBundle, "");
  ctx = {
    workdir,
    grantedPaths: [],
    skillPaths: [],
    bundledSkillPaths: [],
    configDir: path.join(factoryHome, "agents/a/config"),
    kits: [],
    cliBundle,
    factoryHome,
    home: tmp("of-t23-userhome-"),
    dockerSockets: ["/var/run/docker.sock"],
  };
  mounts = [
    { source: workdir, target: workdir, readOnly: false },
    { source: cliBundle, target: CLI_BUNDLE_TARGET, readOnly: true },
  ];
  docker = new FakeDockerClient();
  docker.images.set(IMAGE, {
    id: "sha256:img1",
    labels: { "io.open-factory.claude.version": "2.1.327" },
  });
  mgr = new ContainerManager({ docker, log, uid: 501, gid: 20, imageLabels: testImageLabels });
});

afterEach(() => {
  vi.useRealTimers();
});

/** Fakes only the clock and setTimeout: checkMounts does real fs I/O, so the test yields with a real setImmediate. */
const fakeClock = () => vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
const until = async (cond: () => boolean) => {
  while (!cond()) await new Promise((r) => setImmediate(r));
};

const inputs = {
  name: "open-factory-p3dh8vcn",
  image: IMAGE,
  imageId: "sha256:img1",
  mounts: [
    { source: "/w", target: "/w", readOnly: false },
    { source: "/b", target: CLI_BUNDLE_TARGET, readOnly: true },
  ],
  uid: 501,
  gid: 20,
  agentId: AGENT,
  specHash: "abc123",
  toolsDir: "/t",
};

test("a container is named open-factory-<ref>", () => {
  expect(containerName("p3dh8vcn")).toBe("open-factory-p3dh8vcn");
});

test("pinned create options and spec hash (changed? check the hardening, then update the pins)", () => {
  expect(createOptions(inputs)).toEqual({
    name: "open-factory-p3dh8vcn",
    Image: "sha256:img1", // the hashed id, never the (retaggable) ref
    Env: ["HOST_UID=501", "HOST_GID=20"],
    Labels: {
      "io.open-factory.agent-id": AGENT,
      "io.open-factory.spec-hash": "abc123",
      "io.open-factory.image-id": "sha256:img1",
      "io.open-factory.image": IMAGE,
    },
    HostConfig: {
      Mounts: [
        { Type: "bind", Source: "/b", Target: CLI_BUNDLE_TARGET, ReadOnly: true },
        { Type: "bind", Source: "/t", Target: "/opt/factory/tools", ReadOnly: false },
        { Type: "bind", Source: "/w", Target: "/w", ReadOnly: false },
      ],
      Tmpfs: { "/run/open-factory": "" },
      ExtraHosts: ["host.docker.internal:host-gateway"],
      SecurityOpt: ["no-new-privileges:true"],
    },
  });
  // The hash is taken over the options themselves: any change to what a container runs with changes it.
  expect(
    specHash({ imageId: "sha256:img1", mounts: inputs.mounts, uid: 501, gid: 20, toolsDir: "/t" }),
  ).toBe("0d4d4d68db2c92f7f3d6790fa76401d168804507ec3f1d79f0fe5db4a6c9415d");
});

test("spec hash changes on image id, mounts and uid; not on anything else passed", () => {
  const base = { imageId: "sha256:a", mounts: inputs.mounts, uid: 501, gid: 20, toolsDir: "/t" };
  const h = specHash(base);
  expect(h).toMatch(/^[0-9a-f]{64}$/);
  expect(specHash({ ...base })).toBe(h);
  expect(specHash({ ...base, mounts: [...inputs.mounts].reverse() })).toBe(h); // sorted
  expect(specHash({ ...base, imageId: "sha256:b" })).not.toBe(h);
  expect(specHash({ ...base, uid: 502 })).not.toBe(h);
  expect(specHash({ ...base, gid: 21 })).not.toBe(h);
  expect(specHash({ ...base, mounts: inputs.mounts.slice(1) })).not.toBe(h);
  expect(
    specHash({
      ...base,
      mounts: [{ ...inputs.mounts[0], readOnly: true } as Mount, ...inputs.mounts.slice(1)],
    }),
  ).not.toBe(h);
  // Extra properties (an agent id, a handle, an image ref) never reach the hash.
  expect(specHash({ ...base, agentId: "x", ref: "y", image: "z" } as typeof base)).toBe(h);
});

test("pull only when missing", async () => {
  const signal = new AbortController().signal;
  await mgr.ensureImage(IMAGE, signal);
  expect(docker.ops()).toEqual(["imageId"]);

  docker.calls = [];
  await mgr.ensureImage("ghcr.io/x/missing:1", signal);
  expect(docker.ops()).toEqual(["imageId", "pull"]);

  docker.pullError = new Error("manifest unknown: manifest unknown");
  await expect(mgr.ensureImage("ghcr.io/x/other:1", signal)).rejects.toThrow(
    "manifest unknown: manifest unknown",
  );
});

test("a container reports the harness version from the image label", async () => {
  const r = await mgr.ensure({
    agentId: AGENT,
    ref: "p3dh8vcn",
    image: IMAGE,
    mounts,
    mountCheck: ctx,
    toolsDir: tools(),
  });
  expect(r.harnessVersions).toEqual({ claude: "2.1.327" });
});

test("first ensure creates with the checked mounts, starts and waits for the ready marker as root", async () => {
  const r = await mgr.ensure({
    agentId: AGENT,
    ref: "p3dh8vcn",
    image: IMAGE,
    mounts,
    mountCheck: ctx,
    toolsDir: tools(),
  });
  expect(r).toEqual({
    containerId: "c1",
    action: "created",
    imageId: "sha256:img1",
    image: IMAGE,
    harnessVersions: { claude: "2.1.327" },
  });
  const create = docker.calls.find((c) => c.op === "create")?.args[0] as ContainerCreateOptions;
  expect(create.name).toBe("open-factory-p3dh8vcn");
  expect(create.Image).toBe("sha256:img1");
  expect(create.HostConfig?.Mounts?.map((m) => [m.Source, m.Target, m.ReadOnly]).sort()).toEqual(
    [
      ...mounts.map((m) => [m.source, m.target, m.readOnly]),
      [tools(), "/opt/factory/tools", false],
    ].sort(),
  );
  expect(docker.calls.find((c) => c.op === "imageLabel")?.args[0]).toBe("sha256:img1");
  const ops = docker.ops();
  expect(ops.indexOf("create")).toBeLessThan(ops.indexOf("start"));
  expect(ops.indexOf("start")).toBeLessThan(ops.indexOf("execRun"));
  expect(docker.calls.find((c) => c.op === "execRun")?.args[1]).toEqual({
    cmd: ["/usr/bin/test", "-f", "/run/open-factory/ready"],
    user: "root",
    env: ["PATH=/usr/sbin:/usr/bin:/sbin:/bin"],
  });
});

test("every root exec names its binary by absolute path and brings a system-only PATH", async () => {
  await mgr.ensure({
    agentId: AGENT,
    ref: "p3dh8vcn",
    image: IMAGE,
    mounts,
    mountCheck: ctx,
    toolsDir: tools(),
  });
  const rootExecs = docker.calls.filter(
    (c) => c.op === "execRun" && (c.args[1] as { user: string }).user === "root",
  );
  expect(rootExecs.length).toBeGreaterThan(0);
  for (const c of rootExecs) {
    const o = c.args[1] as { cmd: string[]; env?: string[] };
    expect(o.cmd[0]).toMatch(/^\/usr\/(s)?bin\//);
    expect(o.env).toEqual(["PATH=/usr/sbin:/usr/bin:/sbin:/bin"]);
  }
});

test("the Docker inside probe is a root exec with an absolute binary and a system-only PATH", async () => {
  docker.images.set(IMAGE, {
    id: "sha256:img1",
    labels: { "io.open-factory.claude.version": "2.1.327", [DOCKER_ENGINE_LABEL]: "27.0.1" },
  });
  const dataDir = path.join(ctx.factoryHome, "state", "agents", "p3dh8vcn", "docker");
  await mgr.ensure({
    agentId: AGENT,
    ref: "p3dh8vcn",
    image: IMAGE,
    mounts,
    mountCheck: ctx,
    toolsDir: tools(),
    dockerInside: "on",
    dockerDataDir: dataDir,
  });
  const probe = docker.calls.find(
    (c) =>
      c.op === "execRun" && (c.args[1] as { cmd: string[] }).cmd.includes(DOCKER_FAILED_MARKER),
  );
  expect(probe?.args[1]).toEqual({
    cmd: ["/usr/bin/test", "-f", DOCKER_FAILED_MARKER],
    user: "root",
    env: ["PATH=/usr/sbin:/usr/bin:/sbin:/bin"],
  });
});

test("re-creates on hash change, starts on match", async () => {
  const first = await mgr.ensure({
    agentId: AGENT,
    ref: "p3dh8vcn",
    image: IMAGE,
    mounts,
    mountCheck: ctx,
    toolsDir: tools(),
  });
  await mgr.stop(AGENT, "p3dh8vcn");

  // Same spec: the stopped container is started again, not re-created.
  docker.calls = [];
  const again = await mgr.ensure({
    agentId: AGENT,
    ref: "p3dh8vcn",
    image: IMAGE,
    mounts,
    mountCheck: ctx,
    toolsDir: tools(),
  });
  expect(again).toMatchObject({ containerId: first.containerId, action: "started" });
  expect(docker.ops()).not.toContain("create");
  expect(docker.ops()).not.toContain("remove");

  // A rebuilt image (new id) changes the hash: stop + remove + create.
  docker.images.set(IMAGE, { id: "sha256:img2", labels: {} });
  docker.calls = [];
  const re = await mgr.ensure({
    agentId: AGENT,
    ref: "p3dh8vcn",
    image: IMAGE,
    mounts,
    mountCheck: ctx,
    toolsDir: tools(),
  });
  expect(re).toEqual({
    containerId: "c2",
    action: "recreated",
    imageId: "sha256:img2",
    image: IMAGE,
    previousImage: IMAGE,
    harnessVersions: {},
  });
  const ops = docker.ops();
  expect(ops.indexOf("stop")).toBeLessThan(ops.indexOf("remove"));
  expect(ops.indexOf("remove")).toBeLessThan(ops.indexOf("create"));
  expect(docker.calls.find((c) => c.op === "stop")?.args).toEqual([first.containerId, 5]);

  // A new grant changes the mounts and so the hash.
  const proj = tmp("of-t23-proj-");
  const grantCtx = { ...ctx, grantedPaths: [proj] };
  const r3 = await mgr.ensure({
    agentId: AGENT,
    ref: "p3dh8vcn",
    image: IMAGE,
    mounts: [...mounts, { source: proj, target: proj, readOnly: false }],
    mountCheck: grantCtx,
    toolsDir: tools(),
  });
  expect(r3.action).toBe("recreated");
});

test("a spec-hash change while another process runs keeps the running container; the next start with no other process recreates it", async () => {
  const base = {
    agentId: AGENT,
    ref: "p3dh8vcn",
    image: IMAGE,
    mounts,
    mountCheck: ctx,
    toolsDir: tools(),
  };
  const logged: string[] = [];
  mgr = new ContainerManager({
    docker,
    log: { ...log, info: (_: object, msg: string) => logged.push(msg) },
    uid: 501,
    gid: 20,
    imageLabels: testImageLabels,
  });
  const first = await mgr.ensure(base);
  // A rebuilt image changes the hash; another process of the workspace runs in the container.
  docker.images.set("old-tag", {
    ...docker.images.get(IMAGE)!,
    labels: { ...docker.images.get(IMAGE)!.labels },
  });
  docker.images.set(IMAGE, { id: "sha256:img2", labels: {} });
  docker.calls = [];
  const kept = await mgr.ensure({ ...base, othersLive: true });
  expect(kept).toMatchObject({ containerId: first.containerId, action: "started" });
  expect(docker.ops()).not.toContain("stop");
  expect(docker.ops()).not.toContain("remove");
  expect(docker.ops()).not.toContain("create");
  expect(docker.containers.get("open-factory-p3dh8vcn")?.running).toBe(true);
  expect(logged).toContain(
    "container spec changed; another process of the workspace runs, so the running container is kept",
  );
  // It reports the container it kept: the image it runs, not the rebuilt one.
  expect(kept).toMatchObject({ imageId: "sha256:img1", image: IMAGE });
  expect(kept.harnessVersions).toEqual(first.harnessVersions);
  expect(
    docker.calls.filter((c) => c.op === "imageLabel").every((c) => c.args[0] === "sha256:img1"),
  ).toBe(true);

  // No other process: the start re-creates it with the new spec.
  const re = await mgr.ensure(base);
  expect(re).toMatchObject({ action: "recreated", imageId: "sha256:img2" });
  expect(re.containerId).not.toBe(first.containerId);

  // A stopped container (nothing runs in it) is re-created even when another process counts as live.
  await mgr.stop(AGENT, "p3dh8vcn");
  docker.images.set(IMAGE, { id: "sha256:img3", labels: {} });
  expect((await mgr.ensure({ ...base, othersLive: true })).action).toBe("recreated");
});

test("checkMounts runs on every ensure, including reuse of a stopped container", async () => {
  await mgr.ensure({
    agentId: AGENT,
    ref: "p3dh8vcn",
    image: IMAGE,
    mounts,
    mountCheck: ctx,
    toolsDir: tools(),
  });
  await mgr.stop(AGENT, "p3dh8vcn");
  docker.calls = [];
  // The same inputs, but the workdir was swapped for a link to the host home after prepare: the reuse of the
  // stopped container must fail closed, unstarted (bind sources resolve again at every start).
  renameSync(ctx.workdir, `${ctx.workdir}.moved`);
  symlinkSync(ctx.home, ctx.workdir);
  await expect(
    mgr.ensure({
      agentId: AGENT,
      ref: "p3dh8vcn",
      image: IMAGE,
      mounts,
      mountCheck: ctx,
      toolsDir: tools(),
    }),
  ).rejects.toThrow(MountRefusedError);
  expect(docker.ops()).not.toContain("start");
  expect(docker.ops()).not.toContain("create");
});

test("a mount that isn't allowed never reaches create", async () => {
  const home = tmp("of-t23-h-");
  await expect(
    mgr.ensure({
      agentId: AGENT,
      ref: "p3dh8vcn",
      image: IMAGE,
      mounts: [...mounts, { source: home, target: home, readOnly: false }],
      mountCheck: ctx,
      toolsDir: tools(),
    }),
  ).rejects.toBeInstanceOf(MountRefusedError);
  expect(docker.ops()).not.toContain("create");
});

test("a running container with the same spec is reused without a start", async () => {
  const first = await mgr.ensure({
    agentId: AGENT,
    ref: "p3dh8vcn",
    image: IMAGE,
    mounts,
    mountCheck: ctx,
    toolsDir: tools(),
  });
  docker.calls = [];
  const r = await mgr.ensure({
    agentId: AGENT,
    ref: "p3dh8vcn",
    image: IMAGE,
    mounts,
    mountCheck: ctx,
    toolsDir: tools(),
  });
  expect(r).toMatchObject({ containerId: first.containerId, action: "started" });
  expect(docker.ops()).not.toContain("create");
  expect(docker.ops()).not.toContain("start");
});

test("ready timeout surfaces the container logs", async () => {
  fakeClock();
  docker.ready = () => false;
  docker.logs = "entrypoint: usermod failed\n";
  const p = mgr.ensure({
    agentId: AGENT,
    ref: "p3dh8vcn",
    image: IMAGE,
    mounts,
    mountCheck: ctx,
    toolsDir: tools(),
  });
  const caught = p.catch((e: unknown) => e);
  await until(() => docker.ops().includes("execRun"));
  await vi.advanceTimersByTimeAsync(29_000);
  expect(docker.ops()).not.toContain("logsTail");
  await vi.advanceTimersByTimeAsync(2_000);
  const err = await caught;
  expect(err).toBeInstanceOf(AgentStartError);
  expect((err as Error).message).toContain("entrypoint: usermod failed");
  expect(docker.calls.find((c) => c.op === "logsTail")?.args).toEqual(["c1", 50]);
  // Polled every 200 ms for 30 s.
  const polls = docker.calls.filter((c) => c.op === "execRun").length;
  expect(polls).toBeGreaterThanOrEqual(140);
  expect(polls).toBeLessThanOrEqual(152);
});

test("a container that exits before it is ready fails the start with its logs", async () => {
  fakeClock();
  docker.ready = (c) => {
    c.running = false; // the entrypoint died
    return false;
  };
  docker.logs = "tini: exec failed\n";
  const p = mgr.ensure({
    agentId: AGENT,
    ref: "p3dh8vcn",
    image: IMAGE,
    mounts,
    mountCheck: ctx,
    toolsDir: tools(),
  });
  const caught = p.catch((e: unknown) => e);
  await until(() => docker.ops().includes("execRun"));
  await vi.advanceTimersByTimeAsync(1_000);
  const err = await caught;
  expect(err).toBeInstanceOf(AgentStartError);
  expect((err as Error).message).toContain("tini: exec failed");
});

test("root host user is refused, even when non-root ids are injected", async () => {
  for (const id of ["getuid", "getgid"] as const) {
    const spy = vi.spyOn(process, id).mockReturnValue(0);
    try {
      // `mgr` was built with injected non-root ids (501/20): they don't hide the server's own root id.
      await expect(
        mgr.ensure({
          agentId: AGENT,
          ref: "p3dh8vcn",
          image: IMAGE,
          mounts,
          mountCheck: ctx,
          toolsDir: tools(),
        }),
      ).rejects.toThrow("The factory runs as root; Docker agents need a non-root host user.");
      await expect(
        new ContainerManager({ docker, log, imageLabels: testImageLabels }).ensure({
          agentId: AGENT,
          ref: "p3dh8vcn",
          image: IMAGE,
          mounts,
          mountCheck: ctx,
          toolsDir: tools(),
        }),
      ).rejects.toThrow("The factory runs as root; Docker agents need a non-root host user.");
    } finally {
      spy.mockRestore();
    }
  }
  expect(docker.ops()).not.toContain("create");
  expect(docker.ops()).not.toContain("start");
});

test("a missing image fails the start (the pull runs before, outside ensure)", async () => {
  await expect(
    mgr.ensure({
      agentId: AGENT,
      ref: "p3dh8vcn",
      image: "nope:1",
      mounts,
      mountCheck: ctx,
      toolsDir: tools(),
    }),
  ).rejects.toBeInstanceOf(AgentStartError);
  expect(docker.ops()).not.toContain("pull");
});

test("stop, stopIfRunning, isRunning and listOurs", async () => {
  expect(await mgr.stopIfRunning(AGENT, "p3dh8vcn")).toBe(false);
  expect(await mgr.isRunning(AGENT, "p3dh8vcn")).toBe(false);
  const { containerId } = await mgr.ensure({
    agentId: AGENT,
    ref: "p3dh8vcn",
    image: IMAGE,
    mounts,
    mountCheck: ctx,
    toolsDir: tools(),
  });
  expect(await mgr.isRunning(AGENT, "p3dh8vcn")).toBe(true);
  expect(await mgr.listOurs()).toEqual([{ id: containerId, agentId: AGENT, running: true }]);
  expect(await mgr.stopIfRunning(AGENT, "p3dh8vcn")).toBe(true);
  expect(docker.calls.at(-1)).toEqual({ op: "stop", args: [containerId, 5] });
  expect(await mgr.stopIfRunning(AGENT, "p3dh8vcn")).toBe(false);
  await mgr.stop(AGENT, "p3dh8vcn"); // a stopped container: no error
  await mgr.stop("ffffffff-none", "ghost"); // no container: no error
  expect(docker.calls.filter((c) => c.op === "listByLabel").map((c) => c.args[0])).toEqual([
    "io.open-factory.agent-id",
  ]);
});

test("a container stop that never answers is bounded", async () => {
  await mgr.ensure({
    agentId: AGENT,
    ref: "p3dh8vcn",
    image: IMAGE,
    mounts,
    mountCheck: ctx,
    toolsDir: tools(),
  });
  docker.stop = () => new Promise<void>(() => {});
  fakeClock();
  const caught = mgr.stop(AGENT, "p3dh8vcn").catch((e: unknown) => e);
  await vi.advanceTimersByTimeAsync(20_000);
  const err = await caught;
  expect(err).toBeInstanceOf(Error);
  expect((err as Error).message).toMatch(/didn't finish within 15 s/);
});

test("a ready check the daemon never answers can't outlast the 30 s deadline", async () => {
  fakeClock();
  docker.execRun = () => new Promise(() => {});
  docker.logs = "still booting\n";
  const caught = mgr
    .ensure({
      agentId: AGENT,
      ref: "p3dh8vcn",
      image: IMAGE,
      mounts,
      mountCheck: ctx,
      toolsDir: tools(),
    })
    .catch((e: unknown) => e);
  await until(() => docker.ops().includes("start"));
  await vi.advanceTimersByTimeAsync(31_000);
  const err = await caught;
  expect(err).toBeInstanceOf(AgentStartError);
  expect((err as Error).message).toContain("wasn't ready within 30 s");
  expect((err as Error).message).toContain("still booting");
});

test("a container with the agent's name that the factory didn't create is never reused, stopped or removed", async () => {
  const name = containerName("p3dh8vcn");
  const foreign: Record<string, string>[] = [{}, { "io.open-factory.agent-id": "someone-else" }];
  for (const labels of foreign) {
    docker.containers.set(name, {
      id: "foreign",
      name,
      running: true,
      labels: { ...labels, "io.open-factory.spec-hash": "copied" },
      opts: {},
    });
    docker.calls = [];
    const msg = `A container named ${name} exists that the factory didn't create.`;
    await expect(
      mgr.ensure({
        agentId: AGENT,
        ref: "p3dh8vcn",
        image: IMAGE,
        mounts,
        mountCheck: ctx,
        toolsDir: tools(),
      }),
    ).rejects.toThrow(msg);
    await expect(mgr.stopIfRunning(AGENT, "p3dh8vcn")).rejects.toThrow(msg);
    await expect(mgr.stop(AGENT, "p3dh8vcn")).rejects.toThrow(msg);
    await expect(mgr.forceRemove(AGENT, "p3dh8vcn")).rejects.toThrow(msg);
    expect(docker.ops()).not.toContain("stop");
    expect(docker.ops()).not.toContain("remove");
    expect(docker.ops()).not.toContain("start");
    expect(docker.ops()).not.toContain("create");
  }
});

test("forceRemove removes the agent's running container with force; a missing one is fine", async () => {
  expect(await mgr.forceRemove(AGENT, "p3dh8vcn")).toBe(false);
  const { containerId } = await mgr.ensure({
    agentId: AGENT,
    ref: "p3dh8vcn",
    image: IMAGE,
    mounts,
    mountCheck: ctx,
    toolsDir: tools(),
  });
  expect(await mgr.forceRemove(AGENT, "p3dh8vcn")).toBe(true);
  expect(docker.calls.at(-1)).toEqual({ op: "remove", args: [containerId, { force: true }] });
  expect(docker.containers.size).toBe(0);
});

test("remove (termination) stops a running container, then removes it; a missing one is fine", async () => {
  expect(await mgr.remove(AGENT, "p3dh8vcn")).toBe(false);
  const { containerId } = await mgr.ensure({
    agentId: AGENT,
    ref: "p3dh8vcn",
    image: IMAGE,
    mounts,
    mountCheck: ctx,
    toolsDir: tools(),
  });
  docker.calls = [];
  expect(await mgr.remove(AGENT, "p3dh8vcn")).toBe(true);
  expect(docker.calls.filter((c) => c.op !== "findContainer")).toEqual([
    { op: "stop", args: [containerId, 5] },
    { op: "remove", args: [containerId, undefined] }, // not forced: it was stopped first
  ]);
  expect(docker.containers.size).toBe(0);
});

test("remove of a stopped container skips the stop; removeListed removes by id with force", async () => {
  const { containerId } = await mgr.ensure({
    agentId: AGENT,
    ref: "p3dh8vcn",
    image: IMAGE,
    mounts,
    mountCheck: ctx,
    toolsDir: tools(),
  });
  await mgr.stop(AGENT, "p3dh8vcn");
  docker.calls = [];
  await mgr.remove(AGENT, "p3dh8vcn");
  expect(docker.ops().filter((op) => op !== "findContainer")).toEqual(["remove"]);

  const again = await mgr.ensure({
    agentId: AGENT,
    ref: "p3dh8vcn",
    image: IMAGE,
    mounts,
    mountCheck: ctx,
    toolsDir: tools(),
  });
  expect(again.containerId).not.toBe(containerId);
  docker.calls = [];
  await mgr.removeListed(again.containerId);
  expect(docker.calls).toEqual([{ op: "remove", args: [again.containerId, { force: true }] }]);
  expect(docker.containers.size).toBe(0);
});

test("a removal that never answers is bounded", async () => {
  await mgr.ensure({
    agentId: AGENT,
    ref: "p3dh8vcn",
    image: IMAGE,
    mounts,
    mountCheck: ctx,
    toolsDir: tools(),
  });
  await mgr.stop(AGENT, "p3dh8vcn");
  docker.remove = () => new Promise<void>(() => {});
  fakeClock();
  const caught = mgr.remove(AGENT, "p3dh8vcn").catch((e: unknown) => e);
  await vi.advanceTimersByTimeAsync(20_000);
  expect((await caught) as Error).toMatchObject({
    message: expect.stringMatching(/^Removing container .* didn't finish within 15 s\.$/),
  });
});

test("hostPort reads the port published after each start, and it changes across starts", async () => {
  const id = await docker.create({
    name: "browser-t-port",
    Image: IMAGE,
    HostConfig: { PortBindings: { "9410/tcp": [{ HostIp: "127.0.0.1", HostPort: "" }] } },
  });
  expect(await docker.hostPort(id, "9410/tcp")).toBeUndefined();
  await docker.start(id);
  const first = await docker.hostPort(id, "9410/tcp");
  expect(first).toBeGreaterThan(0);
  await docker.stop(id, 1);
  await docker.start(id);
  const second = await docker.hostPort(id, "9410/tcp");
  expect(second).toBeGreaterThan(0);
  expect(second).not.toBe(first);
});

test("fake ensureNetwork never recreates, wait resolves on stop or times out, info reports rootless", async () => {
  await docker.ensureNetwork("n", { iccOff: true });
  const net = docker.networks.get("n");
  await docker.ensureNetwork("n", { iccOff: true });
  expect(docker.networks.get("n")).toBe(net);
  const id = await docker.create({ name: "browser-t-wait", Image: IMAGE });
  expect(await docker.wait(id, 10)).toBe("exited"); // not running
  await docker.start(id);
  expect(await docker.wait(id, 10)).toBe("timeout");
  const w = docker.wait(id, 5000);
  await docker.stop(id, 1);
  expect(await w).toBe("exited");
  expect(await docker.info()).toEqual({ rootless: false, runtimes: ["runc"] });
});

// ---------- Docker inside (T-11 spec §6.5, §6.7): the start mode in the container spec ----------

test("turning the setting on re-creates the container (hash differs)", async () => {
  const dataDir = path.join(ctx.factoryHome, "state", "agents", "p3dh8vcn", "docker");
  const first = await mgr.ensure({
    agentId: AGENT,
    ref: "p3dh8vcn",
    image: IMAGE,
    mounts,
    mountCheck: ctx,
    toolsDir: tools(),
  });
  await mgr.stop(AGENT, "p3dh8vcn");
  docker.calls = [];
  const on = await mgr.ensure({
    agentId: AGENT,
    ref: "p3dh8vcn",
    image: IMAGE,
    mounts,
    mountCheck: ctx,
    toolsDir: tools(),
    dockerInside: "on",
    dockerDataDir: dataDir,
  });
  expect(on).toMatchObject({ containerId: "c2", action: "recreated" });
  expect(docker.ops().indexOf("remove")).toBeLessThan(docker.ops().indexOf("create"));
  const create = docker.calls.find((c) => c.op === "create")?.args[0] as ContainerCreateOptions;
  expect(create.HostConfig?.Runtime).toBe("sysbox-runc");
  expect(create.Env).toContain("DOCKER_INSIDE=1");
  expect(create.HostConfig?.Mounts).toContainEqual({
    Type: "bind",
    Source: dataDir,
    Target: "/var/lib/docker",
    ReadOnly: false,
  });
  expect(first.containerId).toBe("c1");

  // Turning it off again re-creates it without the runtime or the bind.
  docker.calls = [];
  const off = await mgr.ensure({
    agentId: AGENT,
    ref: "p3dh8vcn",
    image: IMAGE,
    mounts,
    mountCheck: ctx,
    toolsDir: tools(),
  });
  expect(off.action).toBe("recreated");
  const plain = docker.calls.find((c) => c.op === "create")?.args[0] as ContainerCreateOptions;
  expect(plain.HostConfig?.Runtime).toBeUndefined();
  expect(plain.HostConfig?.Mounts?.map((m) => m.Target)).not.toContain("/var/lib/docker");
});

test("on: the data folder is created 0700 before the create", async () => {
  const dataDir = path.join(ctx.factoryHome, "state", "agents", "p3dh8vcn", "docker");
  let modeAtCreate: number | undefined;
  const create = docker.create.bind(docker);
  docker.create = async (opts) => {
    modeAtCreate = statSync(dataDir).mode & 0o777;
    return create(opts);
  };
  await mgr.ensure({
    agentId: AGENT,
    ref: "p3dh8vcn",
    image: IMAGE,
    mounts,
    mountCheck: ctx,
    toolsDir: tools(),
    dockerInside: "on",
    dockerDataDir: dataDir,
  });
  expect(modeAtCreate).toBe(0o700);
});

test.each([
  ["the data folder", "docker"],
  ["the tools folder", "tools"],
])("on: %s that already exists with a looser mode is tightened to 0700", async (_, which) => {
  const dataDir = path.join(ctx.factoryHome, "state", "agents", "p3dh8vcn", "docker");
  const dir = which === "docker" ? dataDir : tools();
  mkdirSync(dir, { recursive: true, mode: 0o755 });
  chmodSync(dir, 0o755);
  await mgr.ensure({
    agentId: AGENT,
    ref: "p3dh8vcn",
    image: IMAGE,
    mounts,
    mountCheck: ctx,
    toolsDir: tools(),
    dockerInside: "on",
    dockerDataDir: dataDir,
  });
  expect(statSync(dir).mode & 0o777).toBe(0o700);
});

test("a created container has the tools folder, created 0700 and kept when the container is recreated", async () => {
  let modeAtCreate: number | undefined;
  const create = docker.create.bind(docker);
  docker.create = async (opts) => {
    modeAtCreate = statSync(tools()).mode & 0o777;
    return create(opts);
  };
  const base = {
    agentId: AGENT,
    ref: "p3dh8vcn",
    image: IMAGE,
    mounts,
    mountCheck: ctx,
    toolsDir: tools(),
  };
  await mgr.ensure(base);
  expect(modeAtCreate).toBe(0o700);
  writeFileSync(path.join(tools(), "node"), "x");
  docker.images.set(IMAGE, { id: "sha256:img2", labels: {} });
  expect((await mgr.ensure(base)).action).toBe("recreated");
  const creates = docker.calls.filter((c) => c.op === "create");
  for (const c of creates)
    expect((c.args[0] as ContainerCreateOptions).HostConfig?.Mounts).toContainEqual({
      Type: "bind",
      Source: tools(),
      Target: "/opt/factory/tools",
      ReadOnly: false,
    });
  expect(statSync(path.join(tools(), "node")).isFile()).toBe(true);
});

test("a reused container's start recreates a tools folder that went missing", async () => {
  const base = {
    agentId: AGENT,
    ref: "p3dh8vcn",
    image: IMAGE,
    mounts,
    mountCheck: ctx,
    toolsDir: tools(),
  };
  await mgr.ensure(base);
  rmSync(tools(), { recursive: true });
  expect((await mgr.ensure(base)).action).toBe("started");
  expect(statSync(tools()).mode & 0o777).toBe(0o700);
});

test("unavailable:unknown: no runtime, no data bind, DOCKER_INSIDE=unavailable:unknown, never Privileged", async () => {
  await mgr.ensure({
    agentId: AGENT,
    ref: "p3dh8vcn",
    image: IMAGE,
    mounts,
    mountCheck: ctx,
    toolsDir: tools(),
    dockerInside: "unavailable:unknown",
  });
  const create = docker.calls.find((c) => c.op === "create")?.args[0] as ContainerCreateOptions;
  expect(create.Env).toContain("DOCKER_INSIDE=unavailable:unknown");
  expect(create.HostConfig?.Runtime).toBeUndefined();
  expect(create.HostConfig?.Mounts?.map((m) => m.Target)).not.toContain("/var/lib/docker");
  expect(create.HostConfig?.Privileged).toBeUndefined();
});

const readyWaitCase = async (dockerInside: boolean, seconds: number) => {
  fakeClock();
  docker.ready = () => false;
  const dataDir = path.join(ctx.factoryHome, "state", "agents", "p3dh8vcn", "docker");
  const p = mgr.ensure({
    agentId: AGENT,
    ref: "p3dh8vcn",
    image: IMAGE,
    mounts,
    mountCheck: ctx,
    toolsDir: tools(),
    ...(dockerInside ? { dockerInside: "on" as const, dockerDataDir: dataDir } : {}),
  });
  const caught = p.catch((e: unknown) => e);
  await until(() => docker.ops().includes("execRun"));
  await vi.advanceTimersByTimeAsync((seconds - 1) * 1000);
  expect(docker.ops()).not.toContain("logsTail");
  await vi.advanceTimersByTimeAsync(2_000);
  expect(((await caught) as Error).message).toMatch(`wasn't ready within ${seconds} s`);
};

test("an on container's ready wait is 60 s", async () => {
  await readyWaitCase(true, 60);
});

test("every other container's ready wait is 30 s", async () => {
  await readyWaitCase(false, 30);
});
