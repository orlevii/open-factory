import { execFile } from "node:child_process";
import { randomBytes } from "node:crypto";
import { readFileSync, realpathSync } from "node:fs";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { PassThrough } from "node:stream";
import type { BrowserConfig } from "@open-factory/shared";
import Docker from "dockerode";
import Fastify from "fastify";
import { afterAll, afterEach, beforeAll, describe, expect, test } from "vitest";
import { startAgentListener } from "../mcp/listener.ts";
import { AgentTokens } from "../mcp/tokens.ts";
import { dockerodeClient } from "../runtime/docker/client.ts";
import { CdpClient } from "./cdp-client.ts";
import { FETCH_PATTERNS } from "./controller.ts";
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
 * The real-browser smoke tests (spec §16 items 1, 2, 3 and 5, and §5.1's measurements): the real browser image, the real BrowserManager on the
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
  /** The agent's Browser setting proxy (spec §10); none by default. */
  proxy?: BrowserConfig["proxy"];
};

let home: string;
let pages: TestPages;
let manager: BrowserManager;
let tokens: AgentTokens;
let relay: BrowserRelay;
let listener: { port: number; close(): Promise<void> };
let networkCreated = false;
const agents = new Map<string, Agent>();
/** The factory secrets the manager reads (the proxy password), by key. */
const secretValues = new Map<string, string>();

/**
 * The test SOCKS5 proxy's image: microsocks built from a pinned source tag (no binary is committed), removed after.
 * v1.0.5: v1.0.4 segfaults (exit 139) on Chromium's first connections through tinyproxy.
 * Its own network, its port published on the browser network's gateway, as a user's proxy outside that network is.
 */
const SOCKS_IMAGE = "browser-t-microsocks:local";
const SOCKS_DOCKERFILE = `FROM alpine:3.20 AS build
RUN apk add --no-cache build-base
ADD https://github.com/rofl0r/microsocks/archive/refs/tags/v1.0.5.tar.gz /src.tar.gz
RUN tar xzf /src.tar.gz && make -C microsocks-1.0.5 && cp microsocks-1.0.5/microsocks /usr/local/bin/
FROM alpine:3.20
COPY --from=build /usr/local/bin/microsocks /usr/local/bin/microsocks
ENTRYPOINT ["microsocks"]
`;
let socksImageBuilt = false;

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
        return (
          a && {
            ref: a.ref,
            workdir: a.workdir,
            browser: { enabled: true, ...(a.proxy ? { proxy: a.proxy } : {}) },
          }
        );
      },
      secrets: { valueOf: async (key) => secretValues.get(key) },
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
    if (socksImageBuilt) await dk.getImage(SOCKS_IMAGE).remove({ force: true });
  });

  async function newAgent(o: { proxy?: BrowserConfig["proxy"] } = {}): Promise<Agent> {
    const ref = `browser-t-${randomBytes(4).toString("hex")}`;
    const id = `${ref}-agent`;
    const workdir = realpathSync(await mkdtemp(path.join(os.tmpdir(), "browser-int-work-")));
    const abHome = realpathSync(await mkdtemp(path.join(os.tmpdir(), "browser-int-ab-")));
    const a: Agent = {
      id,
      ref,
      workdir,
      abHome,
      token: tokens.mint(id).token,
      ...(o.proxy ? { proxy: o.proxy } : {}),
    };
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

  /** In-container loopback port that proxies to the test pages (test-only; the image's nginx). */
  const SECURE_PORT = 9480;

  /**
   * UA client hints (headers and `navigator.userAgentData`) exist on secure origins only, and the test pages are plain
   * http on the gateway. So a second nginx in the agent's (awake) browser container serves them on its loopback, a
   * potentially trustworthy origin, passing every request header through. Returns that origin.
   */
  async function secureOrigin(a: Agent): Promise<string> {
    const conf = [
      "pid /tmp/pages-nginx.pid;",
      "error_log /tmp/pages-nginx-error.log warn;",
      "worker_processes 1;",
      "events { worker_connections 64; }",
      "http { access_log off;",
      " client_body_temp_path /tmp/pn-body; proxy_temp_path /tmp/pn-proxy; fastcgi_temp_path /tmp/pn-fastcgi;",
      " uwsgi_temp_path /tmp/pn-uwsgi; scgi_temp_path /tmp/pn-scgi;",
      ` server { listen 127.0.0.1:${SECURE_PORT}; location / { proxy_pass ${pages.base}; proxy_http_version 1.1; } } }`,
    ].join("\n");
    const exec = await dk.getContainer(browserContainerName(a.ref)).exec({
      Cmd: [
        "sh",
        "-c",
        'printf "%s\\n" "$1" > /tmp/pages-nginx.conf && nginx -c /tmp/pages-nginx.conf',
        "sh",
        conf,
      ],
      AttachStdout: true,
      AttachStderr: true,
    });
    const stream = await exec.start({});
    let out = "";
    stream.on("data", (d: Buffer) => {
      out += d.toString("utf8");
    });
    await new Promise<void>((resolve) => stream.on("end", () => resolve()));
    const { ExitCode } = await exec.inspect();
    expect(ExitCode, out).toBe(0);
    return `http://127.0.0.1:${SECURE_PORT}`;
  }

  /** The first request served for `path` (with `from=<from>` in its query, if given), waiting for it. */
  async function seenFor(p: string, from?: string) {
    return until(
      async () =>
        pages.seen.find(
          (s) =>
            s.path === p &&
            (from === undefined || new URLSearchParams(s.search).get("from") === from),
        ),
      (s) => s !== undefined,
    );
  }

  /** What the page `/brands/<name>`'s JavaScript reported for `navigator.userAgentData.brands`. */
  async function jsBrandsOf(name: string): Promise<unknown> {
    const s = await seenFor("/js-brands", name);
    const b = s ? new URLSearchParams(s.search).get("b") : null;
    return b === null ? undefined : JSON.parse(b);
  }

  /**
   * Document, subresource and JavaScript of `/brands/<name>` all name "Google Chrome" (§5.1). `full`: the origin
   * already asked for the full version list (Accept-CH on an earlier page), so the document carries it too.
   */
  async function expectChromeEverywhere(name: string, full = true) {
    const doc = await seenFor(`/brands/${name}`);
    expect(doc?.secChUa, `${name}: document sec-ch-ua`).toContain('"Google Chrome"');
    if (full)
      expect(doc?.secChUaFull, `${name}: document sec-ch-ua-full-version-list`).toContain(
        '"Google Chrome"',
      );
    const sub = await seenFor("/headers.js", name);
    expect(sub?.search, `${name}: subresource`).toContain("sub=1");
    expect(sub?.secChUa, `${name}: subresource sec-ch-ua`).toContain('"Google Chrome"');
    expect(await jsBrandsOf(name), `${name}: navigator.userAgentData`).toEqual(
      expect.arrayContaining(["Google Chrome", "Chromium"]),
    );
  }

  test(
    "tab new <url> and a click-opened popup send the Chrome brand list in the request header and in JavaScript",
    async () => {
      const a = await newAgent();
      await ok(a, "open", `${pages.base}/page/start`);
      const origin = await secureOrigin(a);
      // The origin's first page: its Accept-CH asks for the full version list from here on.
      await ok(a, "open", `${origin}/brands/first`);
      await expectChromeEverywhere("first", false);

      await ok(a, "open", `${origin}/cookie/brands`);

      // A new target opened with a URL: its first document request leaves before the target's override (F2).
      await ok(a, "tab", "new", `${origin}/brands/tabnew`);
      await expectChromeEverywhere("tabnew");
      // The rewritten request kept what the network stack adds after the pause: the cookie.
      expect((await seenFor("/brands/tabnew"))?.cookie).toBe("kept=brands");

      // Click-opened popups, with and without an opener (F1: no committed document when attached).
      await ok(a, "open", `${origin}/opener`);
      await ok(a, "click", "#pop");
      await expectChromeEverywhere("popup");
      // The rewritten popup document kept the Referer the click gave it.
      expect((await seenFor("/brands/popup"))?.referer).toBe(`${origin}/opener`);
      // The click may have moved agent-browser to the popup: back to an opener first.
      await ok(a, "open", `${origin}/opener`);
      await ok(a, "click", "#pop2");
      await expectChromeEverywhere("popup-noopener");

      console.log(
        `[§5.1 brands] ${JSON.stringify(
          pages.seen
            .filter((s) => s.path.startsWith("/brands/") || s.path === "/headers.js")
            .map((s) => ({ path: s.path, search: s.search, secChUa: s.secChUa })),
        )}`,
      );
    },
    TEST_MS,
  );

  test(
    "the document rewrite's cost: 50 navigations with and without it (median Page.loadEventFired)",
    async () => {
      const a = await newAgent();
      const e = await manager.ensureAwake(a.id, "takeover");
      const origin = await secureOrigin(a);
      const controller = manager.controller(a.id);
      expect(controller).toBeDefined();
      const ctl = controller as NonNullable<typeof controller>;

      // Our own connection drives one tab (Page.* only; never Runtime.enable).
      const own = await CdpClient.connect(e);
      try {
        const { targetId } = await own.send<{ targetId: string }>("Target.createTarget", {
          url: "about:blank",
        });
        const { sessionId } = await own.send<{ sessionId: string }>("Target.attachToTarget", {
          targetId,
          flatten: true,
        });
        await own.send("Page.enable", undefined, sessionId);
        let n = 0;
        const navigate = async (): Promise<number> => {
          const loaded = new Promise<void>((resolve) => {
            const off = own.on("Page.loadEventFired", (_p, s) => {
              if (s !== sessionId) return;
              off();
              resolve();
            });
          });
          const t0 = performance.now();
          await own.send("Page.navigate", { url: `${origin}/page/cost?i=${n++}` }, sessionId);
          await loaded;
          return performance.now() - t0;
        };
        for (let i = 0; i < 5; i++) await navigate(); // warm up (with the rewrite on)

        // Alternating, so drift on a busy host lands on both sides alike.
        const withRewrite: number[] = [];
        const without: number[] = [];
        for (let i = 0; i < 50; i++) {
          withRewrite.push(await navigate());
          await ctl.cdp.send("Fetch.disable");
          without.push(await navigate());
          await ctl.cdp.send("Fetch.enable", { patterns: FETCH_PATTERNS });
        }
        const median = (xs: number[]) => {
          const s = [...xs].sort((x, y) => x - y);
          return ((s[(s.length - 1) >> 1] ?? 0) + (s[s.length >> 1] ?? 0)) / 2;
        };
        const p90 = (xs: number[]) => [...xs].sort((x, y) => x - y)[Math.ceil(xs.length * 0.9) - 1];
        const mw = median(withRewrite);
        const mo = median(without);
        console.log(
          `[§5.1 cost] 50 navigations each: median with ${mw.toFixed(2)} ms, without ${mo.toFixed(2)} ms, delta ${(mw - mo).toFixed(2)} ms; p90 with ${p90(withRewrite)?.toFixed(2)} ms, without ${p90(without)?.toFixed(2)} ms`,
        );
        expect(withRewrite).toHaveLength(50);

        // Observational (F2): with the rewrite off, what a tab opened with a URL sends first. Not asserted.
        await ctl.cdp.send("Fetch.disable");
        await ok(a, "tab", "new", `${origin}/brands/no-rewrite`);
        const doc = await seenFor("/brands/no-rewrite");
        console.log(`[§5.1 F2 without the rewrite] tab new document sec-ch-ua: ${doc?.secChUa}`);
      } finally {
        own.close();
      }
    },
    TEST_MS,
  );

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
  /** Runs `docker` with these arguments; rejects with its output on failure. */
  function dockerCli(...args: string[]): Promise<string> {
    return new Promise((resolve, reject) =>
      execFile("docker", args, { timeout: 300_000 }, (err, stdout, stderr) =>
        err ? reject(new Error(`docker ${args[0]}: ${stderr || err.message}`)) : resolve(stdout),
      ),
    );
  }

  type Socks = { ip: string; port: number; close(): Promise<void> };

  /**
   * A SOCKS5 proxy with a username and password (microsocks) in a `browser-t-*` container on its own `browser-t-*`
   * network, published on the browser network's gateway. `hosts` are `name:ip` entries only its resolver knows.
   */
  async function startSocks(o: {
    user: string;
    password: string;
    hosts: string[];
  }): Promise<Socks> {
    if (!socksImageBuilt) {
      const dir = await mkdtemp(path.join(os.tmpdir(), "browser-t-socks-"));
      try {
        await writeFile(path.join(dir, "Dockerfile"), SOCKS_DOCKERFILE);
        await dockerCli("build", "-q", "-t", SOCKS_IMAGE, dir);
        socksImageBuilt = true;
      } finally {
        await rm(dir, { recursive: true, force: true });
      }
    }
    const tag = randomBytes(4).toString("hex");
    const netName = `browser-t-socksnet-${tag}`;
    const net = await dk.createNetwork({ Name: netName, Driver: "bridge" });
    const gateway = await browserGateway();
    let container: Docker.Container | undefined;
    try {
      container = await dk.createContainer({
        name: `browser-t-socks-${tag}`,
        Image: SOCKS_IMAGE,
        Cmd: ["-i", "0.0.0.0", "-p", "1080", "-u", o.user, "-P", o.password],
        ExposedPorts: { "1080/tcp": {} },
        HostConfig: {
          NetworkMode: netName,
          PortBindings: { "1080/tcp": [{ HostIp: gateway, HostPort: "" }] },
          ExtraHosts: o.hosts,
        },
      });
      await container.start();
      const info = await container.inspect();
      const port = Number(info.NetworkSettings.Ports["1080/tcp"]?.[0]?.HostPort);
      const ip = info.NetworkSettings.Networks[netName]?.IPAddress;
      if (!port || !ip) throw new Error("the SOCKS proxy has no published port or address");
      const c = container;
      return {
        ip,
        port,
        close: async () => {
          await c.remove({ force: true }).catch(() => undefined);
          await net.remove().catch(() => undefined);
        },
      };
    } catch (err) {
      await container?.remove({ force: true }).catch(() => undefined);
      await net.remove().catch(() => undefined);
      throw err;
    }
  }

  /** Runs `script` with sh in the agent's browser container, as its own user; returns stdout and stderr. */
  /** A non-TTY container's multiplexed log (8-byte frame headers: stream, 0, 0, 0, size): stdout and stderr as text. */
  function demuxLogs(buf: Buffer): string {
    const out: Buffer[] = [];
    for (let i = 0; i + 8 <= buf.length; ) {
      const size = buf.readUInt32BE(i + 4);
      out.push(buf.subarray(i + 8, i + 8 + size));
      i += 8 + size;
    }
    return Buffer.concat(out).toString("utf8");
  }

  async function execIn(a: Agent, script: string): Promise<string> {
    const exec = await dk.getContainer(browserContainerName(a.ref)).exec({
      Cmd: ["sh", "-c", script],
      AttachStdout: true,
      AttachStderr: true,
    });
    const stream = await exec.start({});
    // Docker's multiplexed stream: demuxed here, so no frame header reaches the output.
    const chunks: Buffer[] = [];
    const sink = new PassThrough();
    sink.on("data", (d: Buffer) => chunks.push(d));
    dk.modem.demuxStream(stream, sink, sink);
    await new Promise<void>((resolve) => stream.on("end", () => resolve()));
    return Buffer.concat(chunks).toString("utf8");
  }

  /** The ICE candidates the `/webrtc?from=<from>` page gathered. */
  async function candidatesOf(from: string): Promise<string[] | undefined> {
    const s = await seenFor("/webrtc-report", from);
    const c = s ? new URLSearchParams(s.search).get("c") : null;
    return c === null ? undefined : (JSON.parse(c) as string[]);
  }

  test(
    "a SOCKS5 proxy with a password (spec §10): the page sees the proxy's address, names resolve at the proxy, WebRTC yields no host candidate, and the password is in no process, env, Cmd or container log",
    async () => {
      const gateway = await browserGateway();
      const pagesPort = new URL(pages.base).port;
      // A ':' and a '#' are fine in tinyproxy's upstream line (F10); '@', quotes and spaces are refused before it.
      const PASSWORD = `pw:with#hash-${randomBytes(6).toString("hex")}`;
      const HIDDEN = "pages-via-proxy.test";
      const socks = await startSocks({
        user: "alice",
        password: PASSWORD,
        hosts: [`${HIDDEN}:${gateway}`],
      });
      try {
        secretValues.set("socks-pw", PASSWORD);
        // The control: a browser with no proxy, for its own address and its WebRTC candidates.
        const plain = await newAgent();
        const a = await newAgent({
          proxy: {
            scheme: "socks5",
            host: gateway,
            port: socks.port,
            username: "alice",
            password: "socks-pw",
          },
        });

        await ok(plain, "open", `${pages.base}/page/direct`);
        const plainIp = (await dk.getContainer(browserContainerName(plain.ref)).inspect())
          .NetworkSettings.Networks[BROWSER_NETWORK]?.IPAddress;
        expect((await seenFor("/page/direct"))?.remote).toBe(plainIp);
        await ok(plain, "open", `${pages.base}/webrtc?from=plain`);
        const plainCandidates = await candidatesOf("plain");

        // Public IP: the page sees the proxy container's address, never the browser container's.
        await ok(a, "open", `${pages.base}/page/via-proxy`);
        expect(await ok(a, "get", "title")).toBe("via-proxy");
        const proxiedIp = (await dk.getContainer(browserContainerName(a.ref)).inspect())
          .NetworkSettings.Networks[BROWSER_NETWORK]?.IPAddress;
        const via = await seenFor("/page/via-proxy");
        expect(via?.remote).toBe(socks.ip);
        expect(via?.remote).not.toBe(proxiedIp);

        // DNS: a name only the proxy's resolver knows loads; the browser container can't resolve it itself.
        await ok(a, "open", `http://${HIDDEN}:${pagesPort}/page/by-name`);
        expect(await ok(a, "get", "title")).toBe("by-name");
        expect((await seenFor("/page/by-name"))?.remote).toBe(socks.ip);
        const local = await execIn(a, `getent hosts ${HIDDEN} || echo unresolved`);
        expect(local.trim()).toBe("unresolved");

        // WebRTC: no host candidate (disable_non_proxied_udp); the control without a proxy has one.
        expect((plainCandidates ?? []).filter((c) => / typ host( |$)/.test(c))).not.toEqual([]);
        await ok(a, "open", `${pages.base}/webrtc?from=proxied`);
        const proxiedCandidates = await candidatesOf("proxied");
        expect(proxiedCandidates).toBeDefined();
        expect((proxiedCandidates ?? []).filter((c) => / typ host( |$)/.test(c))).toEqual([]);

        // The password: not in `docker top`, any process's cmdline or environ, the container's env or Cmd, or its log.
        const container = dk.getContainer(browserContainerName(a.ref));
        const top = await container.top({ ps_args: "-eo pid,args" });
        expect(JSON.stringify(top)).not.toContain(PASSWORD);
        const procs = await execIn(
          a,
          'for p in /proc/[0-9]*; do tr "\\0" " " < $p/cmdline 2>/dev/null; echo; tr "\\0" "\\n" < $p/environ 2>/dev/null; done',
        );
        expect(procs).toContain("tinyproxy -c /run/browser/proxy.conf");
        expect(procs).toContain("--proxy-server=http://127.0.0.1:8118");
        expect(procs).toContain("--webrtc-ip-handling-policy=disable_non_proxied_udp");
        expect(procs).not.toContain(PASSWORD);
        const info = await container.inspect();
        expect(JSON.stringify([info.Config, info.Args, info.Path, info.HostConfig])).not.toContain(
          PASSWORD,
        );
        // stdout and stderr both (tinyproxy and the launcher write to stderr), demuxed here and never printed.
        const raw = await container.logs({ stdout: true, stderr: true, follow: false });
        const logs = info.Config.Tty ? raw.toString("utf8") : demuxLogs(raw);
        expect(logs.length).toBeGreaterThan(0);
        expect(logs).not.toContain(PASSWORD);

        console.log(
          `[§10 leak check] page client address via proxy ${via?.remote} (proxy ${socks.ip}, browser ${proxiedIp}; without a proxy ${plainIp}); ` +
            `${HIDDEN} resolved at the proxy only (browser container: ${local.trim()}); ` +
            `WebRTC candidates with the proxy ${JSON.stringify(proxiedCandidates)}, without ${JSON.stringify(plainCandidates)}; ` +
            "password in docker top / /proc cmdline+environ / inspect / docker logs: none",
        );
      } finally {
        secretValues.delete("socks-pw");
        // The agents' containers go in afterEach; the proxy and its network here.
        for (const ag of agents.values()) await dropAgent(ag);
        agents.clear();
        await socks.close();
      }
    },
    TEST_MS,
  );
});
