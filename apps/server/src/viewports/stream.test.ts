import { afterEach, describe, expect, it } from "vitest";
import type { WebSocket } from "ws";
import { LABEL_AGENT_ID } from "../runtime/docker/containers.ts";
import { FakeDockerClient } from "../runtime/docker/testing/fake-docker.ts";
import { VIEWPORT_BRIDGE } from "./bridge.ts";
import {
  connectUpstream,
  openViewportStream,
  ViewportHibernatedError,
  type ViewportTarget,
  ViewportUnreachableError,
} from "./stream.ts";
import { type FakeStream, startFakeStream } from "./testing/fake-stream.ts";

let fake: FakeStream | undefined;
afterEach(async () => {
  await fake?.close();
  fake = undefined;
});

const nextMessage = (ws: WebSocket) =>
  new Promise<unknown>((resolve, reject) => {
    ws.once("message", (d) => resolve(JSON.parse(d.toString())));
    ws.once("error", reject);
  });

describe("openViewportStream", () => {
  it("a local stream reaches the fake server and receives status", async () => {
    fake = await startFakeStream();
    const stream = await openViewportStream({ runtime: "local" }, fake.port);
    const ws = connectUpstream(stream, fake.port, "/?pacing=ack&maxFps=10");
    const msg = await nextMessage(ws);
    expect(msg).toMatchObject({ type: "status", connected: true, viewportWidth: 1366 });
    ws.send(JSON.stringify({ type: "ack", seq: 1 }));
    await expect.poll(() => fake?.received.length).toBe(1);
    expect(fake.received[0]).toEqual({ type: "ack", seq: 1 });
    expect(fake.urls[0]).toBe("/?pacing=ack&maxFps=10");
    ws.close();
  });

  it("the upstream request carries no Origin header", async () => {
    fake = await startFakeStream();
    const stream = await openViewportStream({ runtime: "local" }, fake.port);
    const ws = connectUpstream(stream, fake.port, "/");
    await nextMessage(ws);
    const headers = fake.upgradeHeaders[0];
    expect(headers).toBeDefined();
    expect(headers?.origin).toBeUndefined();
    expect(headers?.host).toBe(`127.0.0.1:${fake.port}`);
    ws.close();
  });

  it("a closed port rejects with ViewportUnreachableError", async () => {
    const probe = await startFakeStream();
    const { port } = probe;
    await probe.close();
    const started = Date.now();
    const err = await openViewportStream({ runtime: "local" }, port).catch((e) => e);
    expect(err).toBeInstanceOf(ViewportUnreachableError);
    expect(err.code).toBe("viewport_unreachable");
    expect(err.message).not.toContain(String(port));
    expect(Date.now() - started).toBeLessThan(2000);
  });

  it.each([0, 80.5, 70000, Number.NaN, "35031;x" as unknown as number])(
    "port %s is refused before anything is opened",
    async (port) => {
      const docker = dockerWith(true);
      await expect(openViewportStream(dockerTarget(docker), port)).rejects.toBeInstanceOf(
        ViewportUnreachableError,
      );
      await expect(openViewportStream({ runtime: "local" }, port)).rejects.toBeInstanceOf(
        ViewportUnreachableError,
      );
      expect(docker.ops()).toEqual([]);
    },
  );
});

/** A fake daemon with the agent's container (labelled with its id unless `labels` says otherwise), running or stopped. */
const dockerWith = (
  running: boolean,
  labels: Record<string, string> = { [LABEL_AGENT_ID]: AGENT_ID },
) => {
  const docker = new FakeDockerClient();
  dockers.push(docker);
  docker.containers.set(CONTAINER, {
    id: "c-box",
    name: CONTAINER,
    running,
    labels,
    opts: {},
  });
  return docker;
};
const CONTAINER = "of-agent-box";
const AGENT_ID = "agent-box-id";
const dockers: FakeDockerClient[] = [];
afterEach(() => {
  for (const d of dockers.splice(0)) d.killAll();
});
const dockerTarget = (docker: FakeDockerClient, onStderr?: () => void): ViewportTarget => ({
  runtime: "docker",
  docker,
  container: CONTAINER,
  agentId: AGENT_ID,
  ...(onStderr ? { onStderr } : {}),
});
const execCalls = (docker: FakeDockerClient) =>
  docker.calls.filter((c) => c.op === "execStream").map((c) => c.args);

describe("openViewportStream for a Docker agent (the exec bridge)", () => {
  it("a docker stream execs the fixed bridge with the port as argv", async () => {
    const docker = dockerWith(true);
    const stream = await openViewportStream(dockerTarget(docker), 35031);
    stream.on("error", () => {});
    const [[id, o]] = execCalls(docker) as [[string, { cmd: string[] }]];
    expect(id).toBe("c-box");
    expect(o).toEqual({
      cmd: ["node", "-e", VIEWPORT_BRIDGE, "35031"],
      user: "agent",
      workdir: "/",
      env: [],
    });
    expect(o.cmd[2]).toBe(VIEWPORT_BRIDGE);
    expect(o.cmd[3]).toBe("35031");
    // The script never carries the port: it reads argv.
    expect(VIEWPORT_BRIDGE).not.toContain("35031");
    stream.destroy();
  });

  it("the bridge reaches the stream server inside the container and carries both ways", async () => {
    fake = await startFakeStream();
    const docker = dockerWith(true);
    const stream = await openViewportStream(dockerTarget(docker), fake.port);
    const ws = connectUpstream(stream, fake.port, "/?pacing=ack&maxFps=10");
    expect(await nextMessage(ws)).toMatchObject({ type: "status", connected: true });
    ws.send(JSON.stringify({ type: "ack", seq: 7 }));
    await expect.poll(() => fake?.received).toEqual([{ type: "ack", seq: 7 }]);
    expect(fake.upgradeHeaders[0]?.origin).toBeUndefined();
    ws.close();
  });

  it("a stopped container gives hibernated and starts nothing", async () => {
    const docker = dockerWith(false);
    await expect(openViewportStream(dockerTarget(docker), 35031)).rejects.toBeInstanceOf(
      ViewportHibernatedError,
    );
    expect(docker.ops()).toEqual(["findContainer"]);
    expect(docker.containers.get(CONTAINER)?.running).toBe(false);
  });

  it("no container at all is hibernated too, and none is created", async () => {
    const docker = new FakeDockerClient();
    await expect(openViewportStream(dockerTarget(docker), 35031)).rejects.toBeInstanceOf(
      ViewportHibernatedError,
    );
    expect(docker.ops()).toEqual(["findContainer"]);
  });

  it("a running container with the agent's name but another agent's id label (or none) is never exec'd into", async () => {
    for (const docker of [
      dockerWith(true, { [LABEL_AGENT_ID]: "someone-else" }),
      dockerWith(true, {}),
    ]) {
      await expect(openViewportStream(dockerTarget(docker), 35031)).rejects.toBeInstanceOf(
        ViewportUnreachableError,
      );
      expect(docker.ops()).toEqual(["findContainer"]);
    }
  });

  it("a daemon that never answers is unreachable within the connect timeout", async () => {
    const docker = dockerWith(true);
    docker.findContainer = () => new Promise(() => {});
    const started = Date.now();
    await expect(openViewportStream(dockerTarget(docker), 35031)).rejects.toBeInstanceOf(
      ViewportUnreachableError,
    );
    expect(Date.now() - started).toBeLessThan(4500);
  });

  it("an exec that arrives after the connect timeout is ended, and its bridge with it", async () => {
    fake = await startFakeStream();
    const docker = dockerWith(true);
    let release = () => {};
    const gate = new Promise<void>((r) => {
      release = r;
    });
    const execStream = docker.execStream.bind(docker);
    docker.execStream = async (...args) => {
      const exec = await execStream(...args);
      await gate;
      return exec;
    };
    await expect(openViewportStream(dockerTarget(docker), fake.port)).rejects.toBeInstanceOf(
      ViewportUnreachableError,
    );
    expect(docker.live("c-box")).toHaveLength(1);
    release();
    await expect.poll(() => docker.live("c-box")).toHaveLength(0);
  });

  it("an exec that fails is unreachable, and its message carries no port or container", async () => {
    const docker = dockerWith(true);
    docker.execError = new Error("exec of-agent-box 35031 failed");
    const err = await openViewportStream(dockerTarget(docker), 35031).catch((e) => e);
    expect(err).toBeInstanceOf(ViewportUnreachableError);
    expect(err.message).not.toContain("35031");
    expect(err.message).not.toContain(CONTAINER);
  });

  it("an unreachable daemon is unreachable", async () => {
    const docker = dockerWith(true);
    docker.down = new Error("connect ENOENT /var/run/docker.sock");
    await expect(openViewportStream(dockerTarget(docker), 35031)).rejects.toBeInstanceOf(
      ViewportUnreachableError,
    );
  });

  it("the container stopping mid-stream closes the upstream, never a hang", async () => {
    fake = await startFakeStream();
    const docker = dockerWith(true);
    const stream = await openViewportStream(dockerTarget(docker), fake.port);
    const ws = connectUpstream(stream, fake.port, "/");
    await nextMessage(ws).catch(() => {});
    const closed = new Promise((r) => ws.once("close", r));
    await docker.stop("c-box", 0);
    await closed;
    await expect.poll(() => stream.destroyed).toBe(true);
  });

  it("closing our end closes the exec's stdin: the bridge exits and the server sees the client go", async () => {
    fake = await startFakeStream();
    const docker = dockerWith(true);
    const stream = await openViewportStream(dockerTarget(docker), fake.port);
    const ws = connectUpstream(stream, fake.port, "/");
    await nextMessage(ws);
    expect(docker.live("c-box")).toHaveLength(1);
    ws.terminate();
    stream.destroy();
    await expect.poll(() => docker.live("c-box")).toHaveLength(0);
    await expect.poll(() => fake?.clients()).toBe(0);
  });

  it("the server closing the stream ends the bridge and our end", async () => {
    fake = await startFakeStream();
    const docker = dockerWith(true);
    const stream = await openViewportStream(dockerTarget(docker), fake.port);
    const ws = connectUpstream(stream, fake.port, "/");
    await nextMessage(ws);
    const closed = new Promise((r) => ws.once("close", r));
    await fake.close();
    fake = undefined;
    await closed;
    await expect.poll(() => docker.live("c-box")).toHaveLength(0);
    await expect.poll(() => stream.destroyed).toBe(true);
  });
});
