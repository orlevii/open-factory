import { spawn } from "node:child_process";
import readline from "node:readline";
// A Codex app-server client. The key reaches Codex only via CODEX_HOME/auth.json (a symlink to its key file).
export class Cx {
  constructor(home, { container = null, cwd, env = {} } = {}) {
    this.n = 0;
    this.pending = new Map();
    this.notes = [];
    this.waiters = [];
    this.err = "";
    const extra = Object.entries(env).flatMap(([k, v]) => ["-e", `${k}=${v}`]);
    this.p = container
      ? spawn(
          "docker",
          [
            "exec",
            "-i",
            "-u",
            "1000:1000",
            "-w",
            cwd,
            "-e",
            "HOME=/home/agent",
            "-e",
            "CODEX_HOME=" + home,
            ...extra,
            container,
            "/bin/sh",
            "-c",
            `/usr/bin/setsid /bin/sh -c 'echo $$ > /tmp/b0-${env.PROC ?? "x"}.pid; exec codex app-server'`,
          ],
          { stdio: ["pipe", "pipe", "pipe"] },
        )
      : spawn("codex", ["app-server"], {
          cwd,
          env: { PATH: process.env.PATH, HOME: "/tmp/branches-b0/home", CODEX_HOME: home, ...env },
          stdio: ["pipe", "pipe", "pipe"],
        });
    this.p.stderr.on("data", (d) => (this.err += d));
    readline.createInterface({ input: this.p.stdout }).on("line", (l) => {
      let m;
      try {
        m = JSON.parse(l);
      } catch {
        return;
      }
      if (m.id !== undefined && this.pending.has(m.id)) {
        const [ok, ko] = this.pending.get(m.id);
        this.pending.delete(m.id);
        m.error ? ko(new Error(JSON.stringify(m.error))) : ok(m.result);
      } else if (m.method) {
        this.notes.push(m);
        this.waiters = this.waiters.filter((w) => !w(m));
        if (m.id !== undefined) this.send({ id: m.id, result: { decision: "approved" } });
      }
    });
  }
  send(o) {
    this.p.stdin.write(JSON.stringify(o) + "\n");
  }
  request(method, params, ms = 120000) {
    const id = ++this.n;
    this.send({ id, method, params });
    return new Promise((ok, ko) => {
      this.pending.set(id, [ok, ko]);
      setTimeout(() => ko(new Error("timeout " + method)), ms);
    });
  }
  waitFor(pred, ms = 180000) {
    const hit = this.notes.find(pred);
    if (hit) return Promise.resolve(hit);
    return new Promise((ok, ko) => {
      this.waiters.push((m) => (pred(m) ? (ok(m), true) : false));
      setTimeout(() => ko(new Error("timeout waiting")), ms);
    });
  }
  async init() {
    await this.request("initialize", {
      clientInfo: { name: "b0", title: "b0", version: "1" },
      capabilities: { experimentalApi: false },
    });
    this.send({ method: "initialized", params: {} });
  }
  async startTurn(threadId, text) {
    const r = await this.request("turn/start", {
      threadId,
      input: [{ type: "text", text, text_elements: [] }],
    });
    return r.turn.id;
  }
  async turn(threadId, text) {
    const tid = await this.startTurn(threadId, text);
    await this.waitFor((m) => m.method === "turn/completed" && m.params.turn?.id === tid);
    return tid;
  }
  texts() {
    return this.notes
      .filter((m) => m.method === "item/completed" && m.params.item.type === "agentMessage")
      .map((m) => m.params.item.text);
  }
  close() {
    this.p.kill("SIGTERM");
  }
}
