import { afterEach, describe, expect, it } from "vitest";
import type { WebSocket } from "ws";
import { connectUpstream, openViewportStream, ViewportUnreachableError } from "./stream.ts";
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

  it("docker is not available yet and is unreachable", async () => {
    await expect(
      openViewportStream({ runtime: "docker", containerId: "abc" }, 1234),
    ).rejects.toBeInstanceOf(ViewportUnreachableError);
  });
});
