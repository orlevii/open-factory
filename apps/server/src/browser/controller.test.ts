import { readFileSync, realpathSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type { FastifyBaseLogger } from "fastify";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { FakeDockerClient } from "../runtime/docker/testing/fake-docker.ts";
import { CdpClient, FORBIDDEN_METHODS } from "./cdp-client.ts";
import { BrowserController } from "./controller.ts";
import { type BrowserEndpoint, BrowserManager, type BrowserState } from "./manager.ts";
import { createFakeCdpBrowser, type FakeCdpBrowser } from "./testing/fake-cdp.ts";

const AGENT = "0123456789abcdef-agent";
const REF = "agent-ref1";
const IMAGE = "ghcr.io/orlevii/open-factory/browser:latest";

let home: string;
let workdir: string;
let cdp: FakeCdpBrowser;
let logCalls: { level: string; args: unknown[] }[];
let log: FastifyBaseLogger;

const endpoint = (): BrowserEndpoint => ({
  port: cdp.port,
  token: cdp.token,
  wsPath: `/devtools/browser/${cdp.browserId}`,
});

beforeEach(async () => {
  home = realpathSync(await mkdtemp(path.join(os.tmpdir(), "browser-ctl-home-")));
  workdir = realpathSync(await mkdtemp(path.join(os.tmpdir(), "browser-ctl-work-")));
  cdp = await createFakeCdpBrowser();
  logCalls = [];
  const rec =
    (level: string) =>
    (...args: unknown[]) =>
      void logCalls.push({ level, args });
  log = {
    trace: rec("trace"),
    debug: rec("debug"),
    info: rec("info"),
    warn: rec("warn"),
    error: rec("error"),
    fatal: rec("fatal"),
    child: () => log,
    level: "info",
    silent: rec("silent"),
  } as unknown as FastifyBaseLogger;
});

afterEach(async () => {
  vi.useRealTimers();
  await cdp.close();
  await rm(home, { recursive: true, force: true });
  await rm(workdir, { recursive: true, force: true });
});

describe("BrowserController", () => {
  test("attach sets Browser.setDownloadBehavior allow with the agent's downloads path", async () => {
    const downloadsDir = path.join(workdir, "downloads");
    const c = await BrowserController.attach(endpoint(), { downloadsDir, log });
    try {
      const call = cdp.calls.find((x) => x.method === "Browser.setDownloadBehavior");
      expect(call).toEqual({
        method: "Browser.setDownloadBehavior",
        params: { behavior: "allow", downloadPath: downloadsDir, eventsEnabled: false },
      });
      expect(cdp.connections).toBe(1);
      // The browser-level connection: never a session for this.
      expect(call?.sessionId).toBeUndefined();
    } finally {
      c.dispose();
    }
  });

  test("attach fails, and closes its connection, when the downloads setting is refused", async () => {
    cdp.failNext("Browser.setDownloadBehavior");
    const err = await BrowserController.attach(endpoint(), {
      downloadsDir: path.join(workdir, "downloads"),
      log,
    }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(Error);
    await vi.waitFor(() => expect(cdp.openSockets).toBe(0));
  });

  test("attach with a wrong token rejects instead of pending", async () => {
    const err = await BrowserController.attach(
      { ...endpoint(), token: "wrong" },
      { downloadsDir: workdir, log },
    ).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(Error);
    expect(String(err)).not.toContain(cdp.token);
  });

  test("close sends Browser.close and resolves when the browser goes away, without a drop", async () => {
    const c = await BrowserController.attach(endpoint(), { downloadsDir: workdir, log });
    const drop = vi.fn();
    c.onDrop(drop);
    await c.close();
    expect(cdp.calls.map((x) => x.method)).toContain("Browser.close");
    await new Promise((r) => setTimeout(r, 20));
    expect(drop).not.toHaveBeenCalled();
    c.dispose();
  });

  test("dispose ends the connection without a drop and without Browser.close", async () => {
    const c = await BrowserController.attach(endpoint(), { downloadsDir: workdir, log });
    const drop = vi.fn();
    c.onDrop(drop);
    c.dispose();
    await vi.waitFor(() => expect(cdp.openSockets).toBe(0));
    expect(drop).not.toHaveBeenCalled();
    expect(cdp.calls.map((x) => x.method)).not.toContain("Browser.close");
  });

  test("a dropped connection fires onDrop once", async () => {
    const c = await BrowserController.attach(endpoint(), { downloadsDir: workdir, log });
    const drop = vi.fn();
    c.onDrop(drop);
    cdp.dropConnections();
    await vi.waitFor(() => expect(drop).toHaveBeenCalledTimes(1));
    c.dispose();
    expect(drop).toHaveBeenCalledTimes(1);
  });

  test("onDrop registered after the connection dropped fires at once, once", async () => {
    const c = await BrowserController.attach(endpoint(), { downloadsDir: workdir, log });
    const first = vi.fn();
    c.onDrop(first);
    cdp.dropConnections();
    await vi.waitFor(() => expect(first).toHaveBeenCalledTimes(1));

    const late = vi.fn();
    c.onDrop(late);
    expect(late).toHaveBeenCalledTimes(1);
    c.dispose();
    await new Promise((r) => setTimeout(r, 20));
    expect(late).toHaveBeenCalledTimes(1);
    expect(first).toHaveBeenCalledTimes(1);
  });

  test("onDrop registered after dispose never fires", async () => {
    const c = await BrowserController.attach(endpoint(), { downloadsDir: workdir, log });
    c.dispose();
    await vi.waitFor(() => expect(cdp.openSockets).toBe(0));
    const late = vi.fn();
    c.onDrop(late);
    await new Promise((r) => setTimeout(r, 20));
    expect(late).not.toHaveBeenCalled();
  });
});

describe("CdpClient", () => {
  test("send refuses Runtime.enable, Console.enable, Log.enable and Debugger.enable without writing to the socket", async () => {
    const client = await CdpClient.connect(endpoint());
    try {
      expect([...FORBIDDEN_METHODS].sort()).toEqual(
        ["Console.enable", "Debugger.enable", "Log.enable", "Runtime.enable"].sort(),
      );
      for (const m of [...FORBIDDEN_METHODS, "Console.clearMessages", "Debugger.pause"]) {
        expect(() => client.send(m)).toThrow(/never sent/);
        expect(() => client.send(m, {}, "s1")).toThrow(/never sent/);
      }
      // Frames are ordered: once this answers, anything sent before it reached the browser.
      await client.send("Browser.getVersion");
      expect(cdp.calls.map((c) => c.method)).toEqual(["Browser.getVersion"]);
    } finally {
      client.close();
    }
  });

  test("send resolves results, rejects CDP errors, routes events with their session and keys ids per connection", async () => {
    const a = await CdpClient.connect(endpoint());
    const b = await CdpClient.connect(endpoint());
    try {
      const v = await a.send<{ product: string }>("Browser.getVersion");
      expect(v.product).toMatch(/^Chrome\//);
      cdp.failNext("Target.activateTarget");
      await expect(a.send("Target.activateTarget", { targetId: "x" })).rejects.toThrow(
        /Target.activateTarget failed/,
      );
      // Each connection numbers its own requests: b's first id is answered as b's.
      expect(await b.send("Page.createIsolatedWorld", { frameId: "F" }, "s1")).toEqual({
        executionContextId: 1,
      });
      expect(cdp.calls.at(-1)).toEqual({
        method: "Page.createIsolatedWorld",
        params: { frameId: "F" },
        sessionId: "s1",
      });

      const seen: { params: unknown; sessionId?: string }[] = [];
      const off = a.on("Target.attachedToTarget", (params, sessionId) =>
        seen.push({ params, sessionId }),
      );
      await a.send("Target.setAutoAttach", {
        autoAttach: true,
        waitForDebuggerOnStart: true,
        flatten: true,
      });
      await vi.waitFor(() => expect(seen.length).toBe(1));
      off();
      cdp.attachTarget();
      await a.send("Browser.getVersion");
      expect(seen.length).toBe(1);
    } finally {
      a.close();
      b.close();
    }
  });

  test("pipelined sends all go out before any answer", async () => {
    const client = await CdpClient.connect(endpoint());
    try {
      cdp.neverAnswer("Emulation.setUserAgentOverride");
      const pending = client.send("Emulation.setUserAgentOverride", { userAgent: "x" }, "s1");
      pending.catch(() => {});
      await client.send("Runtime.runIfWaitingForDebugger", {}, "s1");
      expect(cdp.calls.map((c) => c.method)).toEqual([
        "Emulation.setUserAgentOverride",
        "Runtime.runIfWaitingForDebugger",
      ]);
    } finally {
      client.close();
    }
  });

  test("a close rejects the pending sends, fires onClose once and refuses later sends", async () => {
    const client = await CdpClient.connect(endpoint());
    cdp.neverAnswer("Browser.getVersion");
    const pending = client.send("Browser.getVersion");
    const closed = vi.fn();
    client.onClose(closed);
    cdp.dropConnections();
    await expect(pending).rejects.toThrow(/closed/);
    await vi.waitFor(() => expect(closed).toHaveBeenCalledTimes(1));
    await expect(client.send("Browser.getVersion")).rejects.toThrow(/closed/);
    client.close();
    expect(closed).toHaveBeenCalledTimes(1);
  });

  test("connect asks for no permessage-deflate", async () => {
    const client = await CdpClient.connect(endpoint());
    try {
      expect(cdp.lastExtensions).toBeUndefined();
    } finally {
      client.close();
    }
  });
});

describe("BrowserManager with the controller", () => {
  test("a dropped connection fires onDrop; BrowserManager then reports unreachable and closes the agent's relay sockets, and reconnects only on the next ensureAwake", async () => {
    const docker = new FakeDockerClient();
    docker.images.set(IMAGE, { id: "sha256:browser1", labels: {} });
    docker.portFor = (c) => {
      const run = c.opts.HostConfig?.Mounts?.find((m) => m.Target === "/run/browser")?.Source;
      if (!run) throw new Error("no run dir mount");
      cdp.token = readFileSync(path.join(run, "token"), "utf8");
      return cdp.port;
    };
    const m = new BrowserManager({
      docker,
      config: { factoryHome: home, browserImage: IMAGE, factoryTimezone: "Europe/Paris" },
      uid: 1000,
      gid: 1000,
      holds: { agentAwake: () => true, takenOver: () => false, requestOpen: () => false },
      agentOf: async (id) =>
        id === AGENT ? { ref: REF, workdir, browser: { enabled: true } } : undefined,
      secrets: { valueOf: async () => undefined },
      log,
      env: {},
    });
    // The relay (Task 2.7) closes the agent's sockets on this change; here a stand-in socket set.
    const relaySockets = new Set(["socket-1", "socket-2"]);
    const states: BrowserState[] = [];
    m.onChange((id, s) => {
      if (id !== AGENT) return;
      states.push(s.state);
      if (s.state === "unreachable") relaySockets.clear();
    });

    await m.ensureAwake(AGENT, "agent");
    const controller = m.controller(AGENT);
    expect(controller).toBeInstanceOf(BrowserController);
    const drop = vi.fn();
    controller?.onDrop(drop);
    expect(cdp.connections).toBe(1);

    vi.useFakeTimers({
      shouldAdvanceTime: true,
      toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "Date"],
    });
    cdp.dropConnections();
    await vi.waitFor(() => expect(drop).toHaveBeenCalledTimes(1));
    expect(m.state(AGENT)).toBe("unreachable");
    expect(states).toEqual(["starting", "awake", "unreachable"]);
    expect(relaySockets.size).toBe(0);
    expect(m.controller(AGENT)).toBeUndefined();
    expect(logCalls.some((l) => l.args.includes("browser controller dropped"))).toBe(true);

    // No background retry loop (T15).
    const versionHits = cdp.versionHits;
    await vi.advanceTimersByTimeAsync(30_000);
    expect(cdp.connections).toBe(1);
    expect(cdp.versionHits).toBe(versionHits);
    expect(m.state(AGENT)).toBe("unreachable");
    vi.useRealTimers();

    // The next ensureAwake reattaches to the still-running container: no new container.
    const creates = docker.ops().filter((o) => o === "create").length;
    await m.ensureAwake(AGENT, "agent");
    expect(cdp.connections).toBe(2);
    expect(m.state(AGENT)).toBe("awake");
    expect(m.controller(AGENT)).toBeInstanceOf(BrowserController);
    expect(docker.ops().filter((o) => o === "create").length).toBe(creates);
    expect(
      cdp.calls.filter((c) => c.method === "Browser.setDownloadBehavior").map((c) => c.params),
    ).toEqual([
      { behavior: "allow", downloadPath: path.join(workdir, "downloads"), eventsEnabled: false },
      { behavior: "allow", downloadPath: path.join(workdir, "downloads"), eventsEnabled: false },
    ]);
    m.controller(AGENT)?.dispose();
  });
});
