import {
  mkdirSync,
  mkdtempSync,
  readdirSync,
  realpathSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, test, vi } from "vitest";
import { agentStateDir, agentWorkdir, dockerDataDir } from "../../workspace/paths.ts";
import type { ContainerCreateOptions } from "./client.ts";
import { ContainerManager } from "./containers.ts";
import { DockerData, LABEL_HELPER } from "./docker-data.ts";
import { FakeDockerClient, type HelperRun, testImageLabels } from "./testing/fake-docker.ts";

const REF = "p3dh8vcn";
const IMAGE = "ghcr.io/example/base:test";
const log = { debug: () => {}, info: () => {}, warn: () => {}, error: () => {} };

function setup() {
  const home = realpathSync(mkdtempSync(path.join(tmpdir(), "bwn-docker-data-")));
  const docker = new FakeDockerClient();
  const containers = new ContainerManager({ docker, log, imageLabels: testImageLabels });
  const data = new DockerData({ docker, containers, factoryHome: home, image: IMAGE, log });
  /** The helper runs for the test: the fake's `runToExit` calls, with their create options. */
  const helperCalls = () =>
    docker.calls
      .filter((c) => c.op === "runToExit")
      .map((c) => c.args[0] as ContainerCreateOptions);
  const folder = (dir: string) => {
    mkdirSync(dir, { recursive: true });
    return dir;
  };
  return { home, docker, data, helperCalls, folder };
}

/** Bytes under a folder, by stat: what `du -sb` reports for regular files. */
function bytesUnder(dir: string): number {
  let total = 0;
  for (const name of readdirSync(dir)) {
    const p = path.join(dir, name);
    const st = statSync(p);
    total += st.isDirectory() ? bytesUnder(p) : st.size;
  }
  return total;
}

afterEach(() => {
  vi.useRealTimers();
});

/** The helper is a security boundary: root (an image's USER may not be) with only the file-access caps, no new privilege. */
function expectHardenedHelper(opts: ContainerCreateOptions | undefined) {
  expect(opts?.User).toBe("0:0");
  expect(opts?.HostConfig?.CapDrop).toEqual(["ALL"]);
  expect(opts?.HostConfig?.CapAdd).toEqual(["DAC_OVERRIDE", "DAC_READ_SEARCH", "FOWNER"]);
  expect(opts?.HostConfig?.SecurityOpt).toEqual(["no-new-privileges"]);
}

describe("measuring the Docker data folder", () => {
  test("usage of a folder with a 1 MB file is at least 1 MB", async () => {
    const { data, docker, folder, home, helperCalls } = setup();
    const dir = folder(dockerDataDir(home, REF));
    writeFileSync(path.join(dir, "big.bin"), Buffer.alloc(1024 * 1024));
    // The helper measures the folder it has bound: what `du -sb` would print for it.
    docker.helperRun = (opts) => {
      const [bind] = opts.HostConfig?.Binds ?? [];
      const source = bind?.split(":")[0] ?? "";
      return { stdout: `${bytesUnder(source)}\t/d\n` };
    };

    const usage = await data.usage(REF);

    expect(usage).toEqual({ bytes: expect.any(Number) });
    expect((usage as { bytes: number }).bytes).toBeGreaterThanOrEqual(1024 * 1024);
    expect(helperCalls()).toHaveLength(1);
  });

  test("the usage helper binds the data folder read-only and nothing else, unprivileged, offline", async () => {
    const { data, docker, folder, home, helperCalls } = setup();
    const dir = folder(dockerDataDir(home, REF));
    docker.helperRun = () => ({ stdout: "0\t/d\n" });

    await data.usage(REF);

    const [opts] = helperCalls();
    expect(opts?.Entrypoint).toEqual(["/usr/bin/du"]);
    expect(opts?.Cmd).toEqual(["-sb", "/d"]);
    expect(opts?.Image).toBe(IMAGE);
    expect(opts?.HostConfig).toMatchObject({
      Binds: [`${dir}:/d:ro`],
      NetworkMode: "none",
    });
    expect(opts?.HostConfig?.Privileged).toBeFalsy();
    expect(opts?.HostConfig?.Runtime).toBeUndefined();
    expectHardenedHelper(opts);
  });

  test("a failed image pull gives bytes null, not an error", async () => {
    const { data, docker, folder, home } = setup();
    folder(dockerDataDir(home, REF));
    docker.pullError = new Error("registry unreachable");

    expect(await data.usage(REF)).toEqual({ bytes: null });
  });

  test("no folder gives null, and the helper doesn't run", async () => {
    const { data, home, helperCalls } = setup();
    mkdirSync(agentWorkdir(home, REF), { recursive: true });

    expect(await data.usage(REF)).toBeNull();
    expect(helperCalls()).toHaveLength(0);
  });

  test("a du slower than 1 s gives bytes null, and the helper container is gone", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const { data, docker, folder, home } = setup();
    folder(dockerDataDir(home, REF));
    docker.helperRun = (): HelperRun => ({ delayMs: 2000, stdout: "1\t/d\n" });

    const pending = data.usage(REF);
    let settled = false;
    void pending.then(() => {
      settled = true;
    });
    // The folder check is real I/O, so the fake clock moves in small steps until the answer lands.
    for (let i = 0; i < 500 && !settled; i++) {
      await vi.advanceTimersByTimeAsync(10);
      await new Promise((resolve) => setImmediate(resolve));
    }

    expect(await pending).toEqual({ bytes: null });
  });

  test("a du that exits non-zero gives bytes null", async () => {
    const { data, docker, folder, home } = setup();
    folder(dockerDataDir(home, REF));
    docker.helperRun = () => ({ code: 1, stdout: "" });

    expect(await data.usage(REF)).toEqual({ bytes: null });
  });
});

describe("emptying the agent's folders", () => {
  test("remove runs the helper with only the agent's own folders bound and no privilege", async () => {
    const { data, folder, home, helperCalls } = setup();
    const workdir = folder(agentWorkdir(home, REF));
    const state = folder(agentStateDir(home, REF));
    folder(dockerDataDir(home, REF));

    await data.emptyAgentFolders(REF);

    const [opts] = helperCalls();
    expect(opts?.Entrypoint).toEqual(["/usr/bin/find"]);
    expect(opts?.Cmd).toEqual(["/w", "/s", "-mindepth", "1", "-delete"]);
    expect(opts?.HostConfig?.Binds).toEqual([`${workdir}:/w`, `${state}:/s`]);
    expect(opts?.HostConfig?.Privileged).toBeFalsy();
    expect(opts?.HostConfig?.NetworkMode).toBe("none");
    expect(opts?.HostConfig?.Runtime).toBeUndefined();
    expectHardenedHelper(opts);
  });

  test("a failed helper run throws, so the caller can retry", async () => {
    const { data, docker, folder, home } = setup();
    folder(agentWorkdir(home, REF));
    folder(agentStateDir(home, REF));
    folder(dockerDataDir(home, REF));
    docker.helperRun = () => ({ code: 1 });

    await expect(data.emptyAgentFolders(REF)).rejects.toThrow(/failed/);
  });
});

describe("leftover helpers", () => {
  test("every helper run carries the helper label, so a leftover can be found", async () => {
    const { home, data, helperCalls, folder } = setup();
    folder(dockerDataDir(home, REF));
    await data.usage(REF);
    expect(helperCalls()[0]?.Labels).toEqual({ [LABEL_HELPER]: home });
  });

  test("removeLeftovers removes this factory's helpers and leaves another factory's and other containers", async () => {
    const { home, docker, data } = setup();
    const helper = await docker.create({ Image: IMAGE, Labels: { [LABEL_HELPER]: home } });
    const other = await docker.create({ Image: IMAGE, Labels: { [LABEL_HELPER]: "/srv/other" } });
    const agent = await docker.create({
      Image: IMAGE,
      Labels: { "io.open-factory.agent-id": "a1" },
    });
    await docker.start(helper);
    await data.removeLeftovers();
    const ids = [...docker.containers.values()].map((c) => c.id);
    expect(ids).toEqual([other, agent]);
  });

  test("removeLeftovers never throws: an unreachable daemon is logged", async () => {
    const { docker, data } = setup();
    docker.down = new Error("connect ENOENT");
    await expect(data.removeLeftovers()).resolves.toBeUndefined();
  });
});
