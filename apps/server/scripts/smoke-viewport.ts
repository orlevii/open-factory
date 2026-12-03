// Two-viewer smoke for the viewport relay (viewport plan Task 2.10 step 1). Not part of `pnpm test`.
// Starts the built server (`pnpm build` first) as its own process on PORT (default 3168) with a temp FACTORY_HOME, a
// throwaway database on DATABASE_URL's Postgres (an admin URL; never :5432) and the fake claude, and points one local
// agent's viewport at the test fake stream (apps/server/src/viewports/testing/fake-stream.ts), which this script feeds
// a JPEG at 10 fps. Then: frames per viewer and the server's CPU (pidstat on the server's pid only) with 0, 1, 2 and 4
// viewers; then two signed-in humans: take over, the other sees it, viewer input refused, driver input reaches the
// stream, hand back with a note, and the agent's status `paused` throughout. Prints no secret.
//   DATABASE_URL=postgres://postgres:postgres@localhost:5468/postgres node --import tsx apps/server/scripts/smoke-viewport.ts [--frame <jpeg>]
import { type ChildProcess, spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { closeSync, mkdtempSync, openSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createDb } from "@open-factory/db";
import { createFakeClaude } from "@open-factory/harness/testing";
import WebSocket from "ws";
import { startFakeStream } from "../src/viewports/testing/fake-stream.ts";

const REPO = fileURLToPath(new URL("../../../", import.meta.url));
const PORT = Number(process.env.PORT ?? 3168);
const AGENT_PORT = PORT + 1;
const adminUrl = process.env.DATABASE_URL;
if (!adminUrl || new URL(adminUrl).port === "5432" || new URL(adminUrl).port === "") {
  console.error("Set DATABASE_URL to a throwaway Postgres admin URL (never port 5432).");
  process.exit(2);
}
if (PORT === 3000 || PORT === 3001) {
  console.error("PORT 3000/3001 belong to the live factory.");
  process.exit(2);
}
const frameArg = process.argv.indexOf("--frame");
const JPEG = (
  frameArg > 0 ? readFileSync(process.argv[frameArg + 1] as string) : randomBytes(18_000)
).toString("base64");

const t0 = Date.now();
const log = (m: string) => console.log(`[smoke +${((Date.now() - t0) / 1000).toFixed(1)}s] ${m}`);
let failures = 0;
const check = (name: string, cond: boolean, detail = "") => {
  if (!cond) failures++;
  log(`${cond ? "PASS" : "FAIL"} ${name}${detail ? ` (${detail})` : ""}`);
};
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

const home = mkdtempSync(path.join(tmpdir(), "smoke-viewport-"));
const dbName = `smoke_vp_${randomBytes(4).toString("hex")}`;
const dbUrl = (() => {
  const u = new URL(adminUrl);
  u.pathname = `/${dbName}`;
  return u.toString();
})();
const base = `http://127.0.0.1:${PORT}`;
const admin = createDb(adminUrl);
let server: ChildProcess | undefined;
let fake: Awaited<ReturnType<typeof startFakeStream>> | undefined;
let pump: ReturnType<typeof setInterval> | undefined;
const sockets: WebSocket[] = [];

async function cleanup() {
  if (pump) clearInterval(pump);
  for (const s of sockets) s.terminate();
  await fake?.close().catch(() => {});
  if (server?.pid && server.exitCode === null) {
    const exited = new Promise<void>((r) => server?.once("exit", () => r()));
    server.kill("SIGTERM");
    const killer = setTimeout(() => server?.kill("SIGKILL"), 25_000);
    await exited;
    clearTimeout(killer);
  }
  await admin.sql.unsafe(`drop database if exists ${dbName} with (force)`).catch(() => {});
  await admin.close().catch(() => {});
  rmSync(home, { recursive: true, force: true });
}

/** pidstat on one pid (async): the mean %CPU over `n` samples of `every` seconds. */
const pidstat = (pid: number, every: number, n: number) =>
  new Promise<number>((resolve) => {
    let out = "";
    const p = spawn("pidstat", ["-h", "-u", "-p", String(pid), String(every), String(n)]);
    p.stdout.on("data", (d) => {
      out += d;
    });
    p.on("close", () => {
      const v = out
        .split("\n")
        .map((l) => l.trim().split(/\s+/))
        .filter((f) => f.length > 8 && /^[\d:]+$/.test(f[0] ?? "") && f[2] === String(pid))
        .map((f) => Number(f[7]));
      resolve(v.length ? v.reduce((a, b) => a + b, 0) / v.length : Number.NaN);
    });
  });

async function signUp(name: string, handle: string, invite?: string) {
  const r = await fetch(`${base}/api/auth/sign-up/email`, {
    method: "POST",
    headers: { "content-type": "application/json", origin: base },
    body: JSON.stringify({
      name,
      handle,
      email: `${handle}@example.com`,
      password: "smoke-password-1",
      ...(invite ? { invite } : {}),
    }),
  });
  if (!r.ok) throw new Error(`sign-up ${handle}: ${r.status}`);
  return r.headers
    .getSetCookie()
    .map((c) => c.split(";")[0])
    .join("; ");
}
async function api(cookie: string, method: string, p: string, body?: unknown) {
  const r = await fetch(base + p, {
    method,
    headers: { "content-type": "application/json", origin: base, cookie },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await r.text();
  if (!r.ok) throw new Error(`${method} ${p} -> ${r.status} ${text.slice(0, 200)}`);
  return text ? JSON.parse(text) : undefined;
}

type Msg = { type: string; [k: string]: unknown };
function viewer(cookie: string, ref: string) {
  const ws = new WebSocket(`ws://127.0.0.1:${PORT}/api/agents/${ref}/viewport`, {
    headers: { cookie, origin: base },
  });
  sockets.push(ws);
  const v = {
    ws,
    msgs: [] as Msg[],
    frames: 0,
    send: (m: unknown) => ws.send(JSON.stringify(m)),
    async until(pred: (m: Msg) => boolean, ms = 5000): Promise<Msg> {
      const end = Date.now() + ms;
      for (;;) {
        const m = v.msgs.find(pred);
        if (m) return m;
        if (Date.now() > end) throw new Error("timed out waiting for a viewport message");
        await sleep(25);
      }
    },
  };
  ws.on("message", (d) => {
    const m = JSON.parse(String(d)) as Msg;
    if (m.type === "frame") {
      v.frames++;
      v.send({ type: "ack", seq: m.seq });
    } else v.msgs.push(m);
  });
  return new Promise<typeof v>((resolve, reject) => {
    ws.once("open", () => resolve(v));
    ws.once("error", reject);
  });
}
const control = (you: string, phase: string) => (m: Msg) =>
  m.type === "control" && m.you === you && m.phase === phase;

async function main() {
  await admin.sql.unsafe(`create database ${dbName}`);
  const claude = createFakeClaude({ scenario: "reply", dir: path.join(home, "fake-claude") });
  const logFd = openSync(path.join(home, "server.log"), "a");
  server = spawn(process.execPath, [path.join(REPO, "apps/server/dist/index.js")], {
    cwd: REPO,
    env: {
      PATH: process.env.PATH ?? "",
      HOME: process.env.HOME ?? home,
      TZ: "UTC",
      NODE_ENV: "production",
      DATABASE_URL: dbUrl,
      FACTORY_SECRET_KEY: randomBytes(32).toString("base64"),
      FACTORY_HOME: path.join(home, "factory"),
      PORT: String(PORT),
      FACTORY_AGENT_PORT: String(AGENT_PORT),
      PUBLIC_URL: base,
      FACTORY_ALLOW_LOCAL_RUNTIME: "true",
      FACTORY_DEFAULT_IMAGE: "smoke-no-such-image:none",
      FACTORY_CLAUDE_BIN: claude.bin,
      FACTORY_HOST_CLAUDE_DIR: path.join(home, "claude-host"),
      LOG_LEVEL: "warn",
    },
    stdio: ["ignore", logFd, logFd],
  });
  closeSync(logFd);
  const pid = server.pid as number;
  log(`server pid ${pid} on ${base}, db ${dbName}`);
  for (const end = Date.now() + 60_000; ; ) {
    if (server.exitCode !== null) throw new Error(`server exited (${server.exitCode})`);
    try {
      if ((await fetch(`${base}/api/me`)).status < 500) break;
    } catch {}
    if (Date.now() > end) throw new Error("server not ready in 60 s");
    await sleep(250);
  }

  const dana = await signUp("Dana Smoke", "dana");
  const { link } = await api(dana, "POST", "/api/invites", {});
  const ada = await signUp("Ada Smoke", "ada", new URL(link).searchParams.get("invite") ?? "");
  await api(dana, "POST", "/api/credentials", {
    name: "claude-main",
    harness: "claude",
    kind: "api_key",
    value: "fake-credential-value-for-smoke",
  });
  const me = await api(dana, "GET", "/api/me");
  const { agent } = await api(dana, "POST", "/api/agents", {
    handle: "browser",
    displayName: "Browser Agent",
    harness: "claude",
    credential: "claude-main",
    runtime: "local",
    reportsTo: me.ref,
  });
  const ref = agent.ref as string;

  fake = await startFakeStream();
  // The agent's runtime isn't loaded yet (nothing touched it), so its first load reads these columns, as after a
  // register_viewport (whose MCP path the route and runtime tests cover).
  const db = createDb(dbUrl);
  await db.sql.unsafe(
    `update agents set viewport_kind = 'agent-browser', viewport_port = ${fake.port}, viewport_registered_at = now() where id = (select id from principals where ref = '${ref}')`,
  );
  const status = async () => (await api(dana, "GET", `/api/agents/${ref}`)).agent.status as string;
  const detail = (await api(dana, "GET", `/api/agents/${ref}`)).agent;
  check("the agent's live summary has the viewport", detail.viewport?.kind === "agent-browser");

  let seq = 0;
  pump = setInterval(() => {
    fake?.send({
      type: "frame",
      seq: ++seq,
      data: JPEG,
      metadata: { deviceWidth: 1280, deviceHeight: 800 },
    });
  }, 100);

  // ---- CPU per viewer ----
  const rows: string[] = [];
  const measure = async (label: string, vs: { frames: number }[], secs: number) => {
    await sleep(3000);
    for (const v of vs) v.frames = 0;
    const c0 = process.cpuUsage();
    const s0 = Date.now();
    const cpu = await pidstat(pid, 5, secs / 5);
    const el = (Date.now() - s0) / 1000;
    const c = process.cpuUsage(c0);
    const row = `${label}: server ${cpu.toFixed(1)}% CPU, fps/viewer [${vs.map((v) => (v.frames / el).toFixed(1)).join(", ")}], this script (fake stream + clients) ${(((c.user + c.system) / 1e6 / el) * 100).toFixed(1)}%`;
    rows.push(row);
    log(row);
  };
  await measure("0 viewers", [], 20);
  const a = await viewer(dana, ref);
  await measure("1 viewer", [a], 30);
  const b = await viewer(ada, ref);
  await measure("2 viewers", [a, b], 30);
  const extra = [await viewer(dana, ref), await viewer(ada, ref)];
  await measure("4 viewers", [a, b, ...extra], 30);
  for (const x of extra) x.ws.close();
  await sleep(500);

  // ---- control between two humans ----
  await a.until((m) => m.type === "source" && m.connected === true);
  await b.until((m) => m.type === "source" && m.connected === true);
  check("both viewers stream", a.frames > 0 && b.frames > 0, `${a.frames} and ${b.frames} frames`);
  check("before: not paused", (await status()) !== "paused", await status());

  const statuses: string[] = [];
  let polling = true;
  const poller = (async () => {
    while (polling) {
      statuses.push(await status());
      await sleep(200);
    }
  })();
  a.msgs.length = 0;
  b.msgs.length = 0;
  a.send({ type: "take_over" });
  const drove = await a.until(control("driver", "driving"));
  const seen = await b.until(
    (m) =>
      control("viewer", "driving")(m) &&
      (m.driver as { name?: string } | null)?.name === "Dana Smoke",
  );
  check("the driver gets you=driver, phase driving", Boolean(drove));
  check(
    "the other viewer sees Dana drive",
    Boolean(seen),
    `you=${seen.you} phase=${seen.phase} driver=${(seen.driver as { name: string }).name}`,
  );
  check(
    "the driver sees 1 other watching",
    (drove.viewers as { count: number } | undefined)?.count === 1,
    JSON.stringify(drove.viewers),
  );

  const before = fake.received.length;
  b.send({ type: "mouse", event: "press", x: 10, y: 10, button: "left", clicks: 1 });
  const refused = await b.until((m) => m.type === "error");
  await sleep(500);
  check(
    "viewer input is refused and never reaches the stream",
    refused.code === "not_driver" &&
      fake.received.slice(before).every((r) => (r as Msg).type === "ack"),
    `error ${refused.code}`,
  );

  const typed = "Qz7Wv9";
  a.send({ type: "mouse", event: "press", x: 400, y: 300, button: "left", clicks: 1 });
  a.send({ type: "mouse", event: "release", x: 400, y: 300, button: "left", clicks: 1 });
  for (const ch of typed) {
    a.send({ type: "key", event: "down", key: ch, text: ch });
    a.send({ type: "key", event: "up", key: ch });
  }
  await sleep(500);
  const inputs = fake.received.slice(before).filter((r) => (r as Msg).type !== "ack") as Msg[];
  check(
    "driver input reaches the stream",
    inputs.filter((m) => m.type === "input_mouse").length === 2 &&
      inputs.filter((m) => m.type === "input_keyboard").length === typed.length * 2,
    inputs.map((m) => `${m.type}/${m.eventType}`).join(" "),
  );

  await sleep(2000);
  a.send({ type: "hand_back", note: "Logged in (smoke)" });
  const back = await a.until((m) => m.type === "handed_back");
  await b.until((m) => m.type === "handed_back");
  await b.until(control("viewer", "watching"));
  polling = false;
  await poller;
  const held = statuses.slice(0, -2);
  check(
    "the agent is paused throughout the drive",
    held.length > 3 && held.every((s) => s === "paused"),
    `${held.length} polls: ${[...new Set(statuses)].join(",")}`,
  );
  check("both viewers hear the hand back", back.reason === "handed_back");
  let after = await status();
  for (let i = 0; i < 50 && after === "paused"; i++) {
    await sleep(200);
    after = await status();
  }
  check("after the hand back the agent is no longer paused", after !== "paused", after);
  let woke = false;
  for (let i = 0; i < 50 && !woke; i++) {
    // The fake claude's stdin log: the hand-back notice (with the note) is the turn it was woken with.
    woke = readFileSync(path.join(home, "fake-claude", "log.jsonl"), "utf8")
      .split("\n")
      .some((l) => l.includes('"kind":"stdin"') && l.includes("Logged in (smoke)"));
    if (!woke) await sleep(200);
  }
  check("the agent wakes with the note", woke);
  const events = (await db.sql.unsafe(
    `select type, payload::text as payload from session_events where agent_id = (select id from principals where ref = '${ref}') and type like 'viewport%' order by seq`,
  )) as { type: string; payload: string }[];
  check(
    "the takeover and hand back are audited, with no typed character",
    events.some((e) => e.type === "viewport_takeover") &&
      events.some((e) => e.type === "viewport_handback" && e.payload.includes("Logged in")) &&
      !events.some((e) => e.payload.includes(typed) || e.payload.includes("input_")),
    events.map((e) => e.type).join(", "),
  );
  await db.close();
  log(`CPU summary:\n  ${rows.join("\n  ")}`);
}

try {
  await main();
} catch (e) {
  failures++;
  console.error(`smoke failed: ${(e as Error).message}`);
} finally {
  await cleanup();
  log(failures ? `${failures} failure(s)` : "all passed");
  process.exitCode = failures ? 1 : 0;
}
