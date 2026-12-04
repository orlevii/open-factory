import { execFile } from "node:child_process";
import { randomBytes } from "node:crypto";
import { readFileSync, realpathSync } from "node:fs";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import Docker from "dockerode";
import Fastify from "fastify";
import { afterAll, afterEach, beforeAll, describe, expect, test } from "vitest";
import { startAgentListener } from "../mcp/listener.ts";
import { AgentTokens } from "../mcp/tokens.ts";
import { dockerodeClient } from "../runtime/docker/client.ts";
import { type BrowserEndpoint, BrowserManager } from "./manager.ts";
import { BrowserRelay } from "./relay.ts";
import { BROWSER_NETWORK, browserContainerName, LABEL_BROWSER_OF } from "./spec.ts";
import {
  DOWNLOAD_BODY,
  DOWNLOAD_NAME,
  startTestPages,
  type TestPages,
} from "./testing/test-pages.ts";

/**
 * The real-browser smoke tests (spec §16 items 2, 3 and 5): the real browser image, the real BrowserManager on the
 * local Docker, the real relay on an agent listener, and stock agent-browser (on PATH, or AGENT_BROWSER_BIN) driving
 * it through AGENT_BROWSER_CDP and AGENT_BROWSER_CDP_HEADERS as an agent does. Each test has its own agent, so its
 * own container (`open-factory-browser-browser-t-*`), profile and workspace. No boot reconcile runs here: the
 * Docker host may carry another factory's containers, and every lookup and removal is scoped to this file's agents.
 * Gated: `FACTORY_BROWSER_TESTS=1`, with `FACTORY_BROWSER_IMAGE` naming a built browser image.
 */

const enabled = process.env.FACTORY_BROWSER_TESTS === "1";
const suite = enabled ? describe : describe.skip;

const IMAGE = process.env.FACTORY_BROWSER_IMAGE ?? "open-factory-browser:test";
const AGENT_BROWSER = process.env.AGENT_BROWSER_BIN ?? "agent-browser";
/** One agent-browser command; the first one also starts the browser (and a slow start answers 504). */
const COMMAND_MS = 60_000;
const TEST_MS = 180_000;

const dk = new Docker();
const docker = dockerodeClient();
const log = Fastify({ logger: { level: process.env.BROWSER_TEST_LOG ?? "silent" } }).log;

type Agent = {
  id: string;
  ref: string;
  workdir: string;
  /** agent-browser's HOME and socket dir. */
  abHome: string;
  token: string;
};

let home: string;
let pages: TestPages;
let manager: BrowserManager;
let tokens: AgentTokens;
let relay: BrowserRelay;
let listener: { port: number; close(): Promise<void> };
let networkCreated = false;
const agents = new Map<string, Agent>();

/** The browser network's gateway: the host address a page in the browser container reaches. */
async function browserGateway(): Promise<string> {
  const net = await dk.getNetwork(BROWSER_NETWORK).inspect();
  const gateway = (net.IPAM?.Config ?? [])
    .map((c: { Gateway?: string }) => c.Gateway)
    .find(Boolean);
  if (!gateway) throw new Error(`${BROWSER_NETWORK} has no gateway`);
  return gateway;
}

/** Only this file's containers: labelled with one of its agents' ids. */
async function containersOf(agentId: string) {
  return dk.listContainers({
    all: true,
    filters: { label: [`${LABEL_BROWSER_OF}=${agentId}`] },
  });
}

suite("the built-in browser with a real Chromium and stock agent-browser", () => {
  beforeAll(async () => {
    home = realpathSync(await mkdtemp(path.join(os.tmpdir(), "browser-int-home-")));
    networkCreated = !(await dk.listNetworks({ filters: { name: [BROWSER_NETWORK] } })).some(
      (n) => n.Name === BROWSER_NETWORK,
    );
    await docker.ensureNetwork(BROWSER_NETWORK, { iccOff: true });
    pages = await startTestPages(await browserGateway());

    tokens = new AgentTokens();
    manager = new BrowserManager({
      docker,
      config: { factoryHome: home, browserImage: IMAGE, factoryTimezone: "UTC" },
      uid: process.getuid?.() ?? 1000,
      gid: process.getgid?.() ?? 1000,
      // Nothing holds a browser up here: a test sleeps it when it wants to.
      holds: { agentAwake: () => false, takenOver: () => false, requestOpen: () => false },
      agentOf: async (id) => {
        const a = agents.get(id);
        return a && { ref: a.ref, workdir: a.workdir, browser: { enabled: true } };
      },
      secrets: { valueOf: async () => undefined },
      log,
    });
    relay = new BrowserRelay({
      tokens,
      isEnded: async () => false,
      browserOn: async (id) => agents.has(id),
      manager,
      log,
    });
    listener = await startAgentListener({
      hosts: ["127.0.0.1"],
      port: 0,
      allowedSources: ["127.0.0.0/8", "::1/128"],
      version: "0.0.0-test",
      tokens,
      isEnded: async () => false,
      mcp: async () => new Response("{}", { status: 200 }),
      log,
      relay,
    });
  });

  afterEach(async () => {
    for (const a of agents.values()) await dropAgent(a);
    agents.clear();
  });

  afterAll(async () => {
    await listener?.close();
    await pages?.close();
    if (networkCreated) {
      const net = dk.getNetwork(BROWSER_NETWORK);
      const attached = Object.keys((await net.inspect()).Containers ?? {});
      if (attached.length === 0) await net.remove();
    }
    if (home) await rm(home, { recursive: true, force: true });
  });

  async function newAgent(): Promise<Agent> {
    const ref = `browser-t-${randomBytes(4).toString("hex")}`;
    const id = `${ref}-agent`;
    const workdir = realpathSync(await mkdtemp(path.join(os.tmpdir(), "browser-int-work-")));
    const abHome = realpathSync(await mkdtemp(path.join(os.tmpdir(), "browser-int-ab-")));
    const a: Agent = { id, ref, workdir, abHome, token: tokens.mint(id).token };
    agents.set(id, a);
    return a;
  }

  /** The agent's daemon, its browser container (closed and removed) and its folders. */
  async function dropAgent(a: Agent) {
    try {
      const pid = Number(readFileSync(path.join(a.abHome, "sockets", `${a.ref}.pid`), "utf8"));
      if (pid > 0) process.kill(pid);
    } catch {
      // No daemon was started.
    }
    await manager.remove(a.id, "ended").catch(() => undefined);
    for (const c of await containersOf(a.id))
      await dk
        .getContainer(c.Id)
        .remove({ force: true })
        .catch(() => undefined);
    await rm(a.workdir, { recursive: true, force: true });
    await rm(a.abHome, { recursive: true, force: true });
  }

  type Run = { code: number; out: string };

  /** One agent-browser command, run as the agent runs it: the relay URL and its token in the environment. */
  function ab(a: Agent, ...args: string[]): Promise<Run> {
    return new Promise((resolve) => {
      execFile(
        AGENT_BROWSER,
        args,
        {
          cwd: a.workdir,
          timeout: COMMAND_MS,
          env: {
            ...process.env,
            HOME: a.abHome,
            AGENT_BROWSER_SOCKET_DIR: path.join(a.abHome, "sockets"),
            AGENT_BROWSER_SESSION: a.ref,
            AGENT_BROWSER_NO_VERSION_CHECK: "1",
            AGENT_BROWSER_CDP: `ws://127.0.0.1:${listener.port}/browser`,
            AGENT_BROWSER_CDP_HEADERS: JSON.stringify({ Authorization: `Bearer ${a.token}` }),
          },
        },
        (err, stdout, stderr) => {
          const code = err ? (typeof err.code === "number" ? err.code : 1) : 0;
          resolve({ code, out: `${stdout}${stderr}`.trim() });
        },
      );
    });
  }

  /** As the instructions tell an agent: a 504 means the browser is still starting, so try again. */
  async function abStarting(a: Agent, ...args: string[]): Promise<Run> {
    for (let i = 0; ; i++) {
      const r = await ab(a, ...args);
      if (r.code === 0 || !r.out.includes("504") || i === 5) return r;
    }
  }

  async function ok(a: Agent, ...args: string[]): Promise<string> {
    const r = await abStarting(a, ...args);
    expect(r, `agent-browser ${args.join(" ")}`).toMatchObject({ code: 0 });
    return r.out;
  }

  /** The browser's page targets, read through the forwarder. */
  async function pageUrls(e: BrowserEndpoint): Promise<string[]> {
    const res = await fetch(`http://127.0.0.1:${e.port}/json/list`, {
      headers: { authorization: `Bearer ${e.token}` },
    });
    const list = (await res.json()) as { type: string; url: string }[];
    return list.filter((t) => t.type === "page").map((t) => t.url);
  }

  async function until<T>(
    read: () => Promise<T>,
    done: (v: T) => boolean,
    ms = 15_000,
  ): Promise<T> {
    const started = Date.now();
    for (;;) {
      const v = await read().catch(() => undefined as T);
      if (v !== undefined && done(v)) return v;
      if (Date.now() - started > ms) return v;
      await new Promise((r) => setTimeout(r, 200));
    }
  }

  async function running(a: Agent): Promise<boolean> {
    const c = await dk.getContainer(browserContainerName(a.ref)).inspect();
    return c.State.Running;
  }

  const cookieSeenOn = (p: string) => pages.seen.filter((s) => s.path === p).map((s) => s.cookie);

  test(
    "stock agent-browser connects through the relay and opens the test page",
    async () => {
      const a = await newAgent();
      await ok(a, "open", `${pages.base}/page/hello`);
      expect(await ok(a, "get", "title")).toBe("hello");
      expect(pages.seen.some((s) => s.path === "/page/hello")).toBe(true);
      // The relay's connection started the browser: awake, with the factory's controller attached.
      expect(manager.state(a.id)).toBe("awake");
      expect(await running(a)).toBe(true);
    },
    TEST_MS,
  );

  test(
    "a cut makes agent-browser fail with 423 Locked, and after restore its next command works",
    async () => {
      const a = await newAgent();
      await ok(a, "open", `${pages.base}/page/before`);

      manager.cut(a.id);
      const cut = await ab(a, "open", `${pages.base}/page/during`);
      expect(cut.code).not.toBe(0);
      expect(cut.out).toContain("423 Locked");
      expect(pages.seen.some((s) => s.path === "/page/during")).toBe(false);

      manager.restore(a.id);
      await ok(a, "open", `${pages.base}/page/after`);
      expect(await ok(a, "get", "title")).toBe("after");
    },
    TEST_MS,
  );

  test(
    "sleep → wake keeps a cookie set just before Browser.close, and restores both open tabs",
    async () => {
      const a = await newAgent();
      await ok(a, "open", `${pages.base}/cookie/graceful`);
      await ok(a, "tab", "new", `${pages.base}/page/second`);

      // The graceful close (Browser.close) right after the cookie: Chromium flushes it on the way out.
      expect(await manager.sleep(a.id, "hibernated")).toBe(true);
      expect(manager.state(a.id)).toBe("sleeping");
      expect(await running(a)).toBe(false);

      const e = await manager.ensureAwake(a.id, "takeover");
      const urls = await until(
        () => pageUrls(e),
        (u) =>
          u.includes(`${pages.base}/cookie/graceful`) && u.includes(`${pages.base}/page/second`),
      );
      expect(urls).toEqual(
        expect.arrayContaining([`${pages.base}/cookie/graceful`, `${pages.base}/page/second`]),
      );

      // agent-browser reconnects through the relay after the sleep closed its connection.
      await ok(a, "open", `${pages.base}/page/check-graceful`);
      expect(cookieSeenOn("/page/check-graceful")).toEqual(["kept=graceful"]);
    },
    TEST_MS,
  );

  test(
    "after a docker stop the next wake starts a working browser; tabs and cookie are not restored (spec §5.5)",
    async () => {
      const a = await newAgent();
      await ok(a, "open", `${pages.base}/cookie/stopped`);
      await ok(a, "tab", "new", `${pages.base}/page/second`);

      // A forced stop (SIGTERM), not Browser.close: the case the graceful close exists to avoid.
      const container = dk.getContainer(browserContainerName(a.ref));
      await container.stop({ t: 10 });
      const exitCode = (await container.inspect()).State.ExitCode;
      // The controller's connection drops with the browser, and the container has exited: sleeping (spec §4.1).
      expect(
        await until(
          async () => manager.state(a.id),
          (s) => s === "sleeping",
        ),
      ).toBe("sleeping");

      const e = await manager.ensureAwake(a.id, "takeover");
      const urls = await until(
        () => pageUrls(e),
        (u) => u.length > 0,
      );
      expect(urls.length).toBeGreaterThan(0);
      // agent-browser reconnects through the relay and drives the restarted browser.
      await ok(a, "open", `${pages.base}/page/check-stopped`);
      expect(await ok(a, "get", "title")).toBe("check-stopped");
      // Observational (T8, spec §5.5): on the measured setup nothing was restored (one new-tab page, cookie gone).
      // Not asserted, so a Chromium that restores more does not fail the test; the log line records what happened.
      console.log(
        `[T8 docker stop] exit code ${exitCode}; tabs after wake: ${JSON.stringify(urls)}; cookie sent after wake: ${JSON.stringify(cookieSeenOn("/page/check-stopped"))}`,
      );
    },
    TEST_MS,
  );

  test(
    "upload <workspace path> fills a file input; a download lands in downloads/",
    async () => {
      const a = await newAgent();
      const file = path.join(a.workdir, "notes.txt");
      await writeFile(file, "hello upload");

      await ok(a, "open", `${pages.base}/upload`);
      await ok(a, "upload", "#file", file);
      expect(await ok(a, "get", "text", "#picked")).toBe("notes.txt 12");

      await ok(a, "open", `${pages.base}/download-page`);
      await ok(a, "click", "#dl");
      const saved = path.join(a.workdir, "downloads", DOWNLOAD_NAME);
      const body = await until(
        () => readFile(saved, "utf8"),
        (b) => b === DOWNLOAD_BODY,
      );
      expect(body).toBe(DOWNLOAD_BODY);
    },
    TEST_MS,
  );
});
