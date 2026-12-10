// B0: the spike's Codex checklist against the real backend. usage: node run.mjs local|docker
import { execFileSync, spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { Cx } from "/tmp/branches-b0/bin/b0lib.mjs";

const mode = process.argv[2];
const R = "/tmp/branches-b0/" + mode;
const CWD = R + "/ws";
const C = mode === "docker" ? "branches-b0-c1" : null;
const out = [];
const log = (...a) => {
  const s = a.map((x) => (typeof x === "string" ? x : JSON.stringify(x))).join(" ");
  out.push(s);
  console.log(s);
};
const usage = new Map(); // turnId -> last tokenUsage.last
const track = (cx, who) =>
  cx.p.stdout.on("data", () => {
    for (const m of cx.notes)
      if (m.method === "thread/tokenUsage/updated")
        usage.set(m.params.turnId ?? "?" + m.params.threadId, { who, ...m.params.tokenUsage.last });
  });
const sh = (cmd, args) => execFileSync(cmd, args, { encoding: "utf8" }).replace(/\0/g, "");
const home = (d, key, tok) =>
  sh("/tmp/branches-b0/bin/home.sh", [d, key, "http://127.0.0.1:3299/mcp"]);
const settings = { cwd: CWD, approvalPolicy: "never", sandbox: "danger-full-access" };
const rolloutOf = (h, tid) => {
  const out = sh("find", [h + "/sessions", "-name", `rollout-*-${tid}.jsonl`])
    .trim()
    .split("\n")[0];
  return out;
};
const lastDone = (file) => {
  let id;
  for (const l of fs.readFileSync(file, "utf8").split("\n")) {
    if (!l) continue;
    const o = JSON.parse(l);
    if (o.type === "event_msg" && o.payload?.type === "task_complete") id = o.payload.turn_id;
  }
  return id;
};
const check = (name, ok, detail = "") => log(ok ? "PASS" : "FAIL", name, detail);

fs.rmSync(R, { recursive: true, force: true });
fs.mkdirSync(CWD, { recursive: true });
const HP = R + "/ws/.codex-home",
  HB = R + "/ws/.codex-home-branch";
home(HP, "parent");
home(HB, "branch");
const stubLog = R + "/mcp.log";
const stub = spawn("node", ["/tmp/branches-b0/mcp-stub.mjs", "3299", stubLog, "127.0.0.1"], {
  stdio: "ignore",
});
fs.writeFileSync(R + "/stub.pid", String(stub.pid));
if (C) {
  sh("docker", [
    "run",
    "-d",
    "--name",
    C,
    "--network",
    "host",
    "-v",
    `${R}:${R}`,
    "-v",
    "/tmp/branches-b0/keys:/tmp/branches-b0/keys:ro",
    "--entrypoint",
    "/bin/sleep",
    "ghcr.io/orlevii/open-factory/base:main",
    "3600",
  ]);
}
const mk = (h, proc, tok) => {
  const cx = new Cx(h, {
    container: C,
    cwd: CWD,
    env: { PROC: proc, OPEN_FACTORY_AGENT_TOKEN: tok },
  });
  track(cx, proc);
  return cx;
};
try {
  // 1+2: parent turn 1, turn 2 in flight, a second process forks at turn 1.
  const A = mk(HP, "parent", "TOKEN-PARENT");
  await A.init();
  const T = (await A.request("thread/start", settings)).thread.id;
  const t1 = await A.turn(T, "Remember the code word PINEAPPLE. Reply with one word: OK");
  const t2 = await A.startTurn(
    T,
    "Remember the code word BANANA. Then run the shell command `sleep 25` and reply with one word: DONE",
  );
  await new Promise((r) => setTimeout(r, 6000));
  const src = rolloutOf(HP, T);
  const anchor = lastDone(src);
  check("anchor = last task_complete while turn 2 runs", anchor === t1, `${anchor} vs ${t1}`);
  const dst = path.join(HB, path.relative(HP, src));
  fs.mkdirSync(path.dirname(dst), { recursive: true });
  fs.copyFileSync(src, dst);
  const B = mk(HB, "branch", "TOKEN-BRANCH");
  await B.init();
  const F = (await B.request("thread/fork", { threadId: T, lastTurnId: anchor, ...settings }))
    .thread.id;
  await B.turn(
    F,
    "Your brief: the topic is pricing and the secret label is MANGO. Now list every code word you were told before this message, words only.",
  );
  const seen = B.texts().at(-1) ?? "";
  check(
    "fork knows turn 1, not the in-flight turn 2",
    /PINEAPPLE/i.test(seen) && !/BANANA/i.test(seen),
    JSON.stringify(seen),
  );
  check(
    "two processes, one workspace: parent turn 2 completes",
    Boolean(await A.waitFor((m) => m.method === "turn/completed" && m.params.turn?.id === t2)),
  );
  // MCP identity
  await A.turn(
    T,
    "Call the whoami tool of the factory MCP server and reply with exactly what it returns.",
  );
  await B.turn(
    F,
    "Call the whoami tool of the factory MCP server and reply with exactly what it returns.",
  );
  const ml = fs.existsSync(stubLog) ? fs.readFileSync(stubLog, "utf8") : "";
  check(
    "MCP identity per process",
    /tools\/call auth=Bearer TOKEN-PARENT/.test(ml) &&
      /tools\/call auth=Bearer TOKEN-BRANCH/.test(ml),
    JSON.stringify([A.texts().at(-1), B.texts().at(-1)]),
  );
  // Per-process key file: empty the parent's; the branch still runs a turn.
  const pk = "/tmp/branches-b0/keys/parent.json";
  const saved = fs.readFileSync(pk);
  fs.writeFileSync(pk, "");
  let ok = true;
  try {
    await B.turn(F, "Reply with one word: STILL");
  } catch (e) {
    ok = false;
  }
  check(
    "emptying the parent's key file leaves the branch working",
    ok && /STILL/i.test(B.texts().at(-1) ?? ""),
    B.texts().at(-1),
  );
  fs.writeFileSync(pk, saved);
  fs.chmodSync(pk, 0o600);
  // Stop one process by its pid while the other works.
  const t5 = await A.startTurn(
    T,
    "Run the shell command `sleep 10` and reply with one word: FINISHED",
  );
  await new Promise((r) => setTimeout(r, 2000));
  if (C) {
    const pid = sh("docker", [
      "exec",
      "-u",
      "1000:1000",
      C,
      "/bin/cat",
      "/tmp/b0-branch.pid",
    ]).trim();
    sh("docker", ["exec", "-u", "1000:1000", C, "/bin/kill", "-TERM", "--", "-" + pid]);
    log("killed in-container group", pid);
  } else {
    B.p.kill("SIGTERM");
  }
  await A.waitFor((m) => m.method === "turn/completed" && m.params.turn?.id === t5);
  check(
    "stopping one process leaves the other finishing its turn",
    /FINISHED/i.test(A.texts().at(-1) ?? ""),
    A.texts().at(-1),
  );
  if (C)
    check(
      "container still up",
      sh("docker", ["inspect", "-f", "{{.State.Running}}", C]).trim() === "true",
    );
  A.close();
  // Resume the fork in a new app-server, then compact, then ask from the brief.
  const B2 = mk(HB, "branch2", "TOKEN-BRANCH");
  await B2.init();
  const r = await B2.request("thread/resume", { threadId: F, ...settings });
  check(
    "thread/resume keeps the thread id",
    r.thread.id === F,
    `${(r.thread.turns ?? []).length} turns`,
  );
  await B2.request("thread/compact/start", { threadId: F });
  await B2.waitFor(
    (m) =>
      m.method === "turn/completed" ||
      m.method === "thread/compacted" ||
      (m.method === "item/completed" && /compact/i.test(m.params.item?.type ?? "")),
    180000,
  ).catch(() => {});
  await new Promise((r) => setTimeout(r, 3000));
  await B2.turn(F, "What is the secret label in your brief? One word.");
  check(
    "after compaction the brief survives",
    /MANGO/i.test(B2.texts().at(-1) ?? ""),
    B2.texts().at(-1),
  );
  B2.close();
} catch (e) {
  log("ERROR", String(e));
} finally {
  try {
    process.kill(stub.pid);
  } catch {}
  if (C) {
    try {
      sh("docker", ["rm", "-f", C]);
    } catch {}
  }
  const tot = { input: 0, cached: 0, cacheWrite: 0, output: 0, reasoning: 0, turns: usage.size };
  for (const u of usage.values()) {
    tot.input += u.inputTokens;
    tot.cached += u.cachedInputTokens;
    tot.cacheWrite += u.cacheWriteInputTokens ?? 0;
    tot.output += u.outputTokens;
    tot.reasoning += u.reasoningOutputTokens;
  }
  log("USAGE", tot);
  fs.writeFileSync(R + "/result.txt", out.join("\n") + "\n");
  process.exit(0);
}
