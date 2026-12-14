// `bwn run` end to end: a stub agent listener on port 0 serves synthetic secrets, and the
// children are real processes (`process.execPath -e …`) given an explicit minimal env.
import { type ChildProcess, spawn } from "node:child_process";
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { Writable } from "node:stream";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from "vitest";
import { type Io, run } from "../commands.ts";
import { launchPipes } from "../run/launch.ts";
import { runCommand } from "./run.ts";

const V = "synthetic-gh-0123456789";
const TOKEN = "synthetic-token-abcdefgh";
const NODE = process.execPath;

let secrets: { env: string; value: string }[] = [];
let fetches = 0;
let server: Server;
let url: string;
const tmp = mkdtempSync(path.join(os.tmpdir(), "bwn-run-"));

beforeAll(async () => {
  server = createServer((_req, res) => {
    fetches++;
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify({ secrets }));
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(async () => {
  server.closeAllConnections();
  await new Promise((r) => server.close(r));
  rmSync(tmp, { recursive: true, force: true });
});
beforeEach(() => {
  secrets = [{ env: "GH_TOKEN", value: V }];
  fetches = 0;
});

/** The exact env bwn sees: never process.env. */
function agentEnv(extra: Record<string, string> = {}): Record<string, string> {
  return { PATH: process.env.PATH ?? "", BROWNIE_URL: url, BROWNIE_AGENT_TOKEN: TOKEN, ...extra };
}

class Sink extends Writable {
  readonly chunks: Buffer[] = [];
  maxBuffered = 0;
  constructor(private readonly slow = false) {
    super({ highWaterMark: 16 * 1024 });
  }
  override _write(c: Buffer, _e: BufferEncoding, cb: (e?: Error | null) => void) {
    this.chunks.push(Buffer.from(c));
    this.maxBuffered = Math.max(this.maxBuffered, this.writableLength);
    if (this.slow) setImmediate(cb);
    else cb();
  }
  bytes(): Buffer {
    return Buffer.concat(this.chunks);
  }
  text(): string {
    return this.bytes().toString("utf8");
  }
}

function harness(
  env: Record<string, string> = agentEnv(),
  opts: { tty?: boolean; stdout?: Writable } = {},
) {
  const out: string[] = [];
  const err: string[] = [];
  const stdout = new Sink();
  const stderr = new Sink();
  const handlers = new Map<string, Set<() => void>>();
  const io: Io = {
    out: (s) => out.push(s),
    err: (s) => err.push(s),
    ask: async () => "",
    askHidden: async () => "",
    env,
    fetch,
    proc: {
      stdout: opts.stdout ?? stdout,
      stderr,
      stdinIsTTY: opts.tty ?? false,
      onSignal(sig, fn) {
        const set = handlers.get(sig) ?? new Set();
        set.add(fn);
        handlers.set(sig, set);
        return () => set.delete(fn);
      },
    },
  };
  const signal = (sig: string) => {
    for (const fn of handlers.get(sig) ?? []) fn();
  };
  const registered = () => [...handlers].filter(([, s]) => s.size > 0).map(([k]) => k);
  return { io, out, err, stdout, stderr, signal, registered };
}

const js = (code: string) => [NODE, "-e", code];

async function until(cond: () => boolean, ms = 5000): Promise<void> {
  const start = Date.now();
  while (!cond()) {
    if (Date.now() - start > ms) throw new Error("timed out waiting");
    await new Promise((r) => setTimeout(r, 10));
  }
}

describe("bwn run in process", () => {
  test("injects the secret under its name", async () => {
    const h = harness();
    expect(await run(["run", ...js("console.log(process.env.GH_TOKEN.length)")], h.io)).toBe(0);
    expect(h.stdout.text()).toBe("23\n");
  });

  test("the child's output is scrubbed", async () => {
    const h = harness();
    expect(await run(["run", ...js("console.log(process.env.GH_TOKEN)")], h.io)).toBe(0);
    expect(h.stdout.text()).toBe("••••GH_TOKEN\n");
  });

  test("stderr is scrubbed through its own scrubber", async () => {
    const h = harness();
    const code = "console.error('e=' + process.env.GH_TOKEN); console.log('o')";
    expect(await run(["run", ...js(code)], h.io)).toBe(0);
    expect(h.stderr.text()).toBe("e=••••GH_TOKEN\n");
    expect(h.stdout.text()).toBe("o\n");
  });

  test("bwn run env shows no values", async () => {
    const h = harness();
    expect(await run(["run", "/usr/bin/env"], h.io)).toBe(0);
    const text = h.stdout.text();
    expect(text).toMatch(/^GH_TOKEN=••••GH_TOKEN$/m);
    expect(text).not.toContain(V);
    expect(text).not.toContain(TOKEN);
    expect(text).not.toContain("BROWNIE_AGENT_TOKEN");
  });

  test("the child gets no agent token and no browser CDP headers", async () => {
    const env = agentEnv({
      AGENT_BROWSER_CDP_HEADERS: JSON.stringify({ Authorization: `Bearer ${TOKEN}` }),
      KEEP_ME: "kept",
    });
    const h = harness(env);
    let seen: Record<string, string> = {};
    const spyLaunch: typeof launchPipes = (c, a, e) => {
      seen = e;
      return launchPipes(c, a, e);
    };
    const code = js(
      "const e=process.env; console.log(JSON.stringify([e.BROWNIE_AGENT_TOKEN ?? null, e.AGENT_BROWSER_CDP_HEADERS ?? null, e.KEEP_ME, !!e.BROWNIE_URL]))",
    );
    expect(await runCommand(code, h.io, spyLaunch)).toBe(0);
    expect(h.stdout.text()).toBe('[null,null,"kept",true]\n');
    expect(Object.keys(seen).sort()).toEqual(["BROWNIE_URL", "GH_TOKEN", "KEEP_ME", "PATH"]);
  });

  test("the agent token is scrubbed from output too", async () => {
    const h = harness();
    expect(await run(["run", ...js(`console.log("t=${TOKEN}")`)], h.io)).toBe(0);
    expect(h.stdout.text()).toBe("t=••••BROWNIE_AGENT_TOKEN\n");
  });

  test("a granted secret overrides a same-named variable", async () => {
    const h = harness(agentEnv({ GH_TOKEN: "stale-env-value" }));
    expect(await run(["run", ...js("console.log(process.env.GH_TOKEN.length)")], h.io)).toBe(0);
    expect(h.stdout.text()).toBe("23\n");
  });

  test("a value split across two child writes is scrubbed", async () => {
    const h = harness();
    const code =
      "const v=process.env.GH_TOKEN; process.stdout.write('a ' + v.slice(0, 9)); setTimeout(() => process.stdout.write(v.slice(9) + ' b\\n'), 20)";
    expect(await run(["run", ...js(code)], h.io)).toBe(0);
    expect(h.stdout.text()).toBe("a ••••GH_TOKEN b\n");
  });

  test("--env aliases a target name", async () => {
    const h = harness();
    const code = js(
      "const e=process.env; console.log(e.GITHUB_PERSONAL_ACCESS_TOKEN === e.GH_TOKEN, e.GH_TOKEN.length)",
    );
    expect(
      await run(["run", "--env", "GITHUB_PERSONAL_ACCESS_TOKEN=GH_TOKEN", "--", ...code], h.io),
    ).toBe(0);
    expect(h.stdout.text()).toBe("true 23\n");
    const h2 = harness();
    expect(
      await run(["run", "--env=ALIAS=GH_TOKEN", ...js("console.log(process.env.ALIAS)")], h2.io),
    ).toBe(0);
    expect(h2.stdout.text()).toBe("••••GH_TOKEN\n");
  });

  test("--env with an unknown secret is 125", async () => {
    const h = harness();
    expect(await run(["run", "--env", "X=NOPE", ...js("1")], h.io)).toBe(125);
    expect(h.err).toEqual(["bwn run: no granted secret named NOPE."]);
  });

  test("--env with a BROWNIE_ target is 125, before any fetch", async () => {
    const h = harness();
    expect(await run(["run", "--env", "BROWNIE_X=GH_TOKEN", ...js("1")], h.io)).toBe(125);
    expect(h.err[0]).toMatch(/^bwn run: /);
    expect(fetches).toBe(0);
  });

  test("usage errors are 125 and fetch nothing", async () => {
    for (const args of [
      [],
      ["--"],
      ["--env"],
      ["--env", "NOEQUALS"],
      ["--env", "1BAD=GH_TOKEN", "true"],
      ["--env", "A=bad-name", "true"],
      ["-x", "true"],
      ["--foo", "true"],
    ]) {
      const h = harness();
      expect(await run(["run", ...args], h.io), JSON.stringify(args)).toBe(125);
      expect(h.err.join("\n")).toMatch(/^bwn run: /);
      expect(h.stdout.text()).toBe("");
    }
    expect(fetches).toBe(0);
  });

  test("after --, a dash-led token is the command", async () => {
    const h = harness();
    expect(await run(["run", "--", "-definitely-not-a-command"], h.io)).toBe(127);
  });

  test("bwn returns only after the child's output has drained, not at its exit", async () => {
    // The shell exits at once; its background job keeps the pipe and writes later.
    const h = harness();
    const script = `(sleep 0.3; printf 'late %s' "$GH_TOKEN") &`;
    expect(await run(["run", "/bin/sh", "-c", script], h.io)).toBe(0);
    expect(h.stdout.text()).toBe("late ••••GH_TOKEN");
  });

  test("a trailing partial pattern is flushed when the stream ends", async () => {
    const h = harness();
    // "synthetic-gh" is a prefix of the value, so the scrubber holds it until the end.
    expect(await run(["run", ...js("process.stdout.write('tail synthetic-gh')")], h.io)).toBe(0);
    expect(h.stdout.text()).toBe("tail synthetic-gh");
  });

  test("exit code passes through", async () => {
    const h = harness();
    expect(await run(["run", ...js("process.exit(7)")], h.io)).toBe(7);
  });

  test("a child killed by a signal is 128 + n", async () => {
    const h = harness();
    expect(await run(["run", ...js("process.kill(process.pid, 'SIGKILL')")], h.io)).toBe(137);
  });

  test("SIGTERM is forwarded and returns 143; handlers are released", async () => {
    const h = harness();
    const p = run(["run", ...js("console.log('ready'); setInterval(() => {}, 1000)")], h.io);
    await until(() => h.stdout.text().includes("ready"));
    expect(h.registered().sort()).toEqual(["SIGHUP", "SIGINT", "SIGQUIT", "SIGTERM"]);
    h.signal("SIGTERM");
    expect(await p).toBe(143);
    expect(h.registered()).toEqual([]);
  });

  test("SIGHUP is forwarded", async () => {
    const h = harness();
    const p = run(["run", ...js("console.log('ready'); setInterval(() => {}, 1000)")], h.io);
    await until(() => h.stdout.text().includes("ready"));
    h.signal("SIGHUP");
    expect(await p).toBe(129);
  });

  test("SIGINT is forwarded when stdin is not a TTY", async () => {
    const h = harness(agentEnv(), { tty: false });
    const p = run(["run", ...js("console.log('ready'); setInterval(() => {}, 1000)")], h.io);
    await until(() => h.stdout.text().includes("ready"));
    h.signal("SIGINT");
    expect(await p).toBe(130);
  });

  test("on a TTY, SIGINT and SIGQUIT are not forwarded but bwn stays alive", async () => {
    const h = harness(agentEnv(), { tty: true });
    const p = run(["run", ...js("console.log('ready'); setInterval(() => {}, 1000)")], h.io);
    await until(() => h.stdout.text().includes("ready"));
    h.signal("SIGINT");
    h.signal("SIGQUIT");
    await new Promise((r) => setTimeout(r, 200));
    let settled = false;
    void p.then(() => {
      settled = true;
    });
    await new Promise((r) => setTimeout(r, 10));
    expect(settled).toBe(false);
    h.signal("SIGTERM");
    expect(await p).toBe(143);
  });

  test("a signal once the child has exited stops the drain, for every signal and on a TTY", async () => {
    for (const [sig, tty] of [
      ["SIGTERM", false],
      ["SIGHUP", false],
      ["SIGINT", false],
      ["SIGQUIT", false],
      ["SIGINT", true],
    ] as const) {
      const h = harness(agentEnv(), { tty });
      // The shell exits 3 at once; its background sleep holds the pipes for 4 s.
      const p = run(["run", "/bin/sh", "-c", "sleep 4 & echo started $!; exit 3"], h.io);
      await until(() => h.stdout.text().includes("started"));
      const sleepPid = Number(/started (\d+)/.exec(h.stdout.text())?.[1]);
      try {
        await new Promise((r) => setTimeout(r, 200));
        const t0 = performance.now();
        h.signal(sig);
        expect(await p, sig).toBe(3);
        expect(performance.now() - t0).toBeLessThan(1000);
        expect(h.registered()).toEqual([]);
      } finally {
        process.kill(sleepPid, "SIGKILL");
      }
    }
  });

  test("an unexpected error is 125 with a fixed message", async () => {
    const h = harness();
    const throwing: typeof launchPipes = () => {
      throw new Error(`boom ${V}`);
    };
    await expect(runCommand(js("1"), h.io, throwing)).rejects.toMatchObject({
      code: 125,
      message: "bwn run: something went wrong.",
    });
  });

  test("a start failure other than not-found or permission is 125, without Node's text", async () => {
    const h = harness();
    expect(await run(["run", "/bin/echo", "a\u0000b"], h.io)).toBe(125);
    expect(h.err).toEqual(["bwn run: /bin/echo: can't run it."]);
  });

  test("a destination that closes while the child is paused releases the child", async () => {
    // Never completes a write, so bwn pauses the child; then it closes without 'drain' or 'error'.
    const stuck = new Writable({ highWaterMark: 1024, write() {} });
    const h = harness(agentEnv(), { stdout: stuck });
    const code = "setInterval(() => process.stdout.write('x'.repeat(4096)), 5)";
    const p = run(["run", ...js(code)], h.io);
    await until(() => stuck.writableNeedDrain);
    stuck.destroy();
    // The child's next write hits a closed pipe: Node exits 1 on the unhandled EPIPE.
    expect(await p).toBe(1);
  });

  test("a missing command is 127; a non-executable file is 126", async () => {
    const h = harness();
    expect(await run(["run", "bwn-definitely-not-a-command"], h.io)).toBe(127);
    expect(h.err).toEqual(["bwn run: bwn-definitely-not-a-command: command not found."]);
    const file = path.join(tmp, "not-executable");
    writeFileSync(file, "#!/bin/sh\necho hi\n");
    chmodSync(file, 0o644);
    const h2 = harness();
    expect(await run(["run", file], h2.io)).toBe(126);
    expect(h2.err).toEqual([`bwn run: ${file}: permission denied.`]);
  });

  test("outside an agent is 125 and spawns nothing", async () => {
    const envs: Record<string, string>[] = [
      { PATH: process.env.PATH ?? "" },
      { BROWNIE_URL: url },
      { BROWNIE_AGENT_TOKEN: TOKEN },
    ];
    for (const env of envs) {
      const h = harness(env);
      let launched = false;
      const spyLaunch: typeof launchPipes = (c, a, e) => {
        launched = true;
        return launchPipes(c, a, e);
      };
      await expect(runCommand(js("1"), h.io, spyLaunch)).rejects.toMatchObject({
        code: 125,
        message: "bwn run works only inside a Brownie agent.",
      });
      expect(launched).toBe(false);
      const h2 = harness(env);
      expect(await run(["run", ...js("1")], h2.io)).toBe(125);
      expect(h2.err).toEqual(["bwn run works only inside a Brownie agent."]);
    }
    expect(fetches).toBe(0);
  });

  test("a fetch failure is 125 with the fetch's message", async () => {
    const h = harness(agentEnv({ BROWNIE_URL: "http://127.0.0.1:1" }));
    expect(await run(["run", ...js("1")], h.io)).toBe(125);
    expect(h.err).toEqual(["bwn run: can't reach Brownie at http://127.0.0.1:1."]);
  });

  test("a short secret is injected, unmasked, with one note", async () => {
    secrets = [
      { env: "GH_TOKEN", value: V },
      { env: "GH_PIN", value: "1234" },
    ];
    const h = harness();
    expect(await run(["run", ...js("console.log(process.env.GH_PIN)")], h.io)).toBe(0);
    expect(h.stdout.text()).toBe("1234\n");
    expect(h.err).toEqual([
      "bwn run: GH_PIN is shorter than 6 characters, so it isn't masked in output.",
    ]);
  });

  test("a malformed secret name or a NUL in a value is refused without echoing", async () => {
    for (const bad of [
      [{ env: "BAD=NAME", value: V }],
      [{ env: "GH_TOKEN", value: `${V}\u0000x` }],
    ]) {
      secrets = bad;
      const h = harness();
      expect(await run(["run", ...js("console.log('ran')")], h.io)).toBe(125);
      expect(h.stdout.text()).toBe("");
      expect(h.err.join("\n")).toMatch(/^bwn run: /);
      expect(h.err.join("\n")).not.toContain(V);
    }
  });

  test("large output: 20 MB arrives whole and scrubbed, under back-pressure, bounded", async () => {
    const sink = new Sink(true);
    const h = harness(agentEnv(), { stdout: sink });
    let drains = 0;
    sink.on("drain", () => drains++);
    const code = `
      const v = process.env.GH_TOKEN;
      let block = ""; while (block.length < 64 * 1024 - 4096) block += ".".repeat(4000) + v + "\\n";
      const chunk = Buffer.from(block);
      let i = 0; const n = 320;
      (function w() { while (i < n) { i++; if (!process.stdout.write(chunk)) return process.stdout.once("drain", w); } })();
    `;
    expect(await run(["run", ...js(code)], h.io)).toBe(0);
    let block = "";
    while (block.length < 64 * 1024 - 4096) block += `${".".repeat(4000)}${V}\n`;
    const expected = block.replaceAll(V, "••••GH_TOKEN").repeat(320);
    const got = sink.text();
    expect(got.length).toBe(expected.length);
    expect(got === expected).toBe(true);
    expect(drains).toBeGreaterThan(0);
    expect(sink.maxBuffered).toBeLessThan(1024 * 1024);
  });

  // The child writes a value prefix, then the rest 5 ms later, while bwn is stalled for
  // longer than the scrubber's 100 ms idle hold. The held prefix must never leave raw.
  const splitWrite = `
    const v = process.env.GH_TOKEN;
    process.stdout.write(".".repeat(100) + v.slice(0, 9));
    setTimeout(() => process.stdout.write(v.slice(9) + "\\n"), 5);
    setTimeout(() => {}, 600);
  `;

  test("back-pressure: a held prefix is not flushed raw while the source is paused", async () => {
    const chunks: Buffer[] = [];
    // Each write takes 300 ms, and the first one already exceeds the high-water mark.
    const slow = new Writable({
      highWaterMark: 16,
      write(c: Buffer, _e, cb) {
        chunks.push(Buffer.from(c));
        setTimeout(cb, 300);
      },
    });
    const h = harness(agentEnv(), { stdout: slow });
    expect(await run(["run", ...js(splitWrite)], h.io)).toBe(0);
    await new Promise<void>((r) => (slow.writableNeedDrain ? slow.once("drain", r) : r()));
    const text = Buffer.concat(chunks).toString();
    expect(text).not.toContain(V);
    expect(text).toContain("••••GH_TOKEN");
  });

  test("a stalled event loop: a held prefix is not flushed raw", async () => {
    const chunks: Buffer[] = [];
    let first = true;
    // The first write blocks bwn's event loop for 300 ms, past the idle hold.
    const stalling = new Writable({
      write(c: Buffer, _e, cb) {
        chunks.push(Buffer.from(c));
        if (first) {
          first = false;
          setImmediate(() => {
            const end = Date.now() + 300;
            while (Date.now() < end) {}
          });
        }
        cb();
      },
    });
    const h = harness(agentEnv(), { stdout: stalling });
    expect(await run(["run", ...js(splitWrite)], h.io)).toBe(0);
    const text = Buffer.concat(chunks).toString();
    expect(text).not.toContain(V);
    expect(text).toContain("••••GH_TOKEN");
  });

  test("notes never echo a secret name that is not plain", async () => {
    secrets = [
      { env: "GH_TOKEN", value: V },
      { env: "gh_pin", value: "1234" },
    ];
    const h = harness();
    expect(await run(["run", ...js("1")], h.io)).toBe(0);
    expect(h.err).toEqual([
      "bwn run: a secret is shorter than 6 characters, so it isn't masked in output.",
    ]);
    secrets = [{ env: "gh_token", value: `${V}\u0000x` }];
    const h2 = harness();
    expect(await run(["run", ...js("1")], h2.io)).toBe(125);
    expect(h2.err).toEqual(["bwn run: a secret has a value the environment can't carry."]);
    secrets = [{ env: "GH_TOKEN", value: `${V}\u0000x` }];
    const h3 = harness();
    expect(await run(["run", ...js("1")], h3.io)).toBe(125);
    expect(h3.err).toEqual(["bwn run: GH_TOKEN has a value the environment can't carry."]);
  });

  test("a closed stdout: the child gets EPIPE and bwn returns", async () => {
    const broken = new Writable({
      write(_c, _e, cb) {
        cb(Object.assign(new Error("write EPIPE"), { code: "EPIPE" }));
      },
    });
    const h = harness(agentEnv(), { stdout: broken });
    const code = "setInterval(() => process.stdout.write(process.env.GH_TOKEN + '\\n'), 5)";
    // Node ignores SIGPIPE, so the child's write fails with EPIPE and it exits 1 on it.
    expect(await run(["run", ...js(code)], h.io)).toBe(1);
  });

  test("bwn run without process IO is an error, not a crash", async () => {
    const h = harness();
    const { proc: _drop, ...noProc } = h.io;
    expect(await run(["run", ...js("1")], noProc)).toBe(125);
  });
});

// The two properties that need real file descriptors: stdin inheritance and bwn dying.
describe("bwn run as a real subprocess", () => {
  let bundle: string;
  const pids: number[] = [];

  beforeAll(async () => {
    bundle = path.join(tmp, "bwn.js");
    await build({
      entryPoints: [fileURLToPath(new URL("../index.ts", import.meta.url))],
      outfile: bundle,
      bundle: true,
      platform: "node",
      format: "esm",
      target: "node24",
      define: { __BROWNIE_VERSION__: JSON.stringify("0.0.0-test") },
      logLevel: "silent",
    });
  });
  // Every bwn and child pid a test starts, killed even when the test fails or times out.
  afterEach(() => {
    for (const pid of pids.splice(0)) {
      try {
        process.kill(pid, "SIGKILL");
      } catch {}
    }
  });

  function bwn(args: string[]): ChildProcess {
    const p = spawn(NODE, [bundle, "run", ...args], {
      env: agentEnv(),
      stdio: ["pipe", "pipe", "pipe"],
    });
    if (p.pid) pids.push(p.pid);
    return p;
  }
  /** A zombie (exited, not yet reaped) counts as dead. */
  const alive = (pid: number) => {
    try {
      process.kill(pid, 0);
      const stat = readFileSync(`/proc/${pid}/stat`, "utf8");
      return stat[stat.lastIndexOf(")") + 2] !== "Z";
    } catch {
      return false;
    }
  };

  test("stdin passes through and JSON-RPC round-trips byte-identical, without a stall", async () => {
    const p = bwn(["--", ...js("process.stdin.on('data', (d) => process.stdout.write(d))")]);
    const received: Buffer[] = [];
    let onData: (() => void) | undefined;
    p.stdout?.on("data", (d: Buffer) => {
      received.push(d);
      onData?.();
    });
    const exited = new Promise<number | null>((r) => p.on("close", (c) => r(c)));
    const sent: string[] = [];
    const latencies: number[] = [];
    for (let id = 1; id <= 21; id++) {
      const msg = `{"jsonrpc":"2.0","id":${id}}\n`;
      sent.push(msg);
      const want = sent.join("");
      const t0 = performance.now();
      const got = new Promise<void>((resolve) => {
        onData = () => {
          if (Buffer.concat(received).toString() === want) resolve();
        };
      });
      p.stdin?.write(msg);
      await got;
      latencies.push(performance.now() - t0);
    }
    p.stdin?.end();
    expect(await exited).toBe(0);
    const all = Buffer.concat(received);
    expect(all.equals(Buffer.from(sent.join("")))).toBe(true);
    expect(all.includes(0x0d)).toBe(false);
    // The scrubber's idle hold is 100 ms: a complete line must not wait for it. The first
    // round trip includes the child's start, so judge the rest by their median, with room
    // for a loaded 2-vCPU runner.
    const rest = latencies.slice(1).sort((a, b) => a - b);
    expect(rest[Math.floor(rest.length / 2)]).toBeLessThan(90);
  });

  test("8 MB through the real bwn arrives whole and scrubbed before it exits", async () => {
    const code = `
      const line = Buffer.from(".".repeat(4000) + process.env.GH_TOKEN + "\\n");
      let i = 0;
      (function w() { while (i < 2000) { i++; if (!process.stdout.write(line)) return process.stdout.once("drain", w); } })();
    `;
    const p = bwn(["--", ...js(code)]);
    const received: Buffer[] = [];
    p.stdout?.on("data", (d: Buffer) => received.push(d));
    // A slow reader: bwn has to wait for its own stdout to drain.
    p.stdout?.pause();
    const resumer = setInterval(() => {
      p.stdout?.resume();
      setTimeout(() => p.stdout?.pause(), 2);
    }, 10);
    const exited = new Promise<number | null>((r) => p.on("close", (c) => r(c)));
    p.stdin?.end();
    const got = await exited;
    clearInterval(resumer);
    expect(got).toBe(0);
    const text = Buffer.concat(received).toString();
    expect(text).toBe(`${".".repeat(4000)}••••GH_TOKEN\n`.repeat(2000));
  });

  test("after bwn is SIGKILLed, nothing more of the child's output reaches bwn's stdout", async () => {
    const pidFile = path.join(tmp, "child.pid");
    const code = `
      require("node:fs").writeFileSync(${JSON.stringify(pidFile)}, String(process.pid));
      let n = 0;
      setInterval(() => process.stdout.write("line " + n++ + " " + process.env.GH_TOKEN + "\\n"), 10);
    `;
    const p = bwn(["--", ...js(code)]);
    const received: Buffer[] = [];
    p.stdout?.on("data", (d: Buffer) => received.push(d));
    const stdoutClosed = new Promise<void>((r) => p.stdout?.on("close", () => r()));
    await until(() => (Buffer.concat(received).toString().match(/line/g) ?? []).length >= 5);
    const childPid = Number(readFileSync(pidFile, "utf8"));
    pids.push(childPid);
    expect(alive(childPid)).toBe(true);
    p.kill("SIGKILL");
    // bwn's stdout closes although the child still runs: the child never held that fd.
    await stdoutClosed;
    const atClose = Buffer.concat(received).length;
    // The orphaned child's pipe to bwn is broken, so its next write fails and it dies.
    await until(() => !alive(childPid), 5000);
    await new Promise((r) => setTimeout(r, 100));
    expect(Buffer.concat(received).length).toBe(atClose);
    const text = Buffer.concat(received).toString();
    expect(text).not.toContain(V);
    expect(text).toContain("••••GH_TOKEN");
  });

  test("SIGTERM after the child exited stops the drain: bwn returns the child's code", async () => {
    // The shell exits at once; its background sleep keeps the pipes open for 4 s.
    const p = bwn(["--", "/bin/sh", "-c", "sleep 4 & echo started $!"]);
    let out = "";
    p.stdout?.on("data", (d: Buffer) => {
      out += d.toString();
    });
    const exited = new Promise<number | null>((r) => p.on("close", (c) => r(c)));
    p.stdin?.end();
    await until(() => /started \d+\n/.test(out));
    const sleepPid = Number(/started (\d+)/.exec(out)?.[1]);
    pids.push(sleepPid);
    await new Promise((r) => setTimeout(r, 200)); // the shell is gone by now
    const t0 = performance.now();
    p.kill("SIGTERM");
    expect(await exited).toBe(0);
    expect(performance.now() - t0).toBeLessThan(1500);
    expect(out).toBe(`started ${sleepPid}\n`);
  });

  test("a single SIGTERM that kills the child ends bwn soon, though a background job holds the pipes", async () => {
    // The shell dies on SIGTERM; its background sleep keeps the pipes open for 30 s. The
    // tail has no newline, so the scrubber may still hold it when the shell dies.
    const script = 'sleep 30 & echo "started $! $GH_TOKEN"; printf "tail $GH_TOKEN"; wait';
    const p = bwn(["--", "/bin/sh", "-c", script]);
    let out = "";
    p.stdout?.on("data", (d: Buffer) => {
      out += d.toString();
    });
    const exited = new Promise<number | null>((r) => p.on("close", (c) => r(c)));
    p.stdin?.end();
    await until(() => /started \d+ /.test(out));
    const sleepPid = Number(/started (\d+)/.exec(out)?.[1]);
    pids.push(sleepPid);
    await new Promise((r) => setTimeout(r, 50)); // the shell is in `wait` by now
    const t0 = performance.now();
    p.kill("SIGTERM");
    expect(await exited).toBe(143);
    expect(performance.now() - t0).toBeLessThan(2000);
    expect(out).toBe(`started ${sleepPid} ••••GH_TOKEN\ntail ••••GH_TOKEN`);
    expect(alive(sleepPid)).toBe(true); // the job itself is left alone, as without bwn
  });
});
