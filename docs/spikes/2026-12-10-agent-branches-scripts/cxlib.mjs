import { spawn } from "node:child_process";
import readline from "node:readline";
export class Cx {
  constructor(home, env = {}) {
    this.n = 0;
    this.pending = new Map();
    this.notes = [];
    this.waiters = [];
    const dock = process.env.CX_DOCKER === "1";
    const cwd = process.env.CX_CWD ?? "/tmp/spike-branches-2/cws";
    const envObj = {
      PATH: process.env.PATH,
      HOME: process.env.HOME,
      CODEX_HOME: home,
      MOCK_KEY: "dummy",
      ...env,
    };
    this.p = dock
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
            "-e",
            "MOCK_KEY=dummy",
            "spike-branches-c1",
            "codex",
            "app-server",
          ],
          { stdio: ["pipe", "pipe", "pipe"] },
        )
      : spawn("codex", ["app-server"], {
          cwd,
          env: {
            PATH: process.env.PATH,
            HOME: process.env.HOME,
            CODEX_HOME: home,
            MOCK_KEY: "dummy",
            ...env,
          },
          stdio: ["pipe", "pipe", "pipe"],
        });
    this.err = "";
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
        if (m.id !== undefined) this.send({ id: m.id, result: {} });
      }
    });
  }
  send(o) {
    this.p.stdin.write(JSON.stringify(o) + "\n");
  }
  request(method, params) {
    const id = ++this.n;
    this.send({ id, method, params });
    return new Promise((ok, ko) => {
      this.pending.set(id, [ok, ko]);
      setTimeout(() => ko(new Error("timeout " + method)), 60000);
    });
  }
  waitFor(pred, ms = 90000) {
    const hit = this.notes.find(pred);
    if (hit) return Promise.resolve(hit);
    return new Promise((ok, ko) => {
      this.waiters.push((m) => (pred(m) ? (ok(m), true) : false));
      setTimeout(() => ko(new Error("timeout waiting")), ms);
    });
  }
  async init() {
    await this.request("initialize", {
      clientInfo: { name: "spike", title: "spike", version: "1" },
      capabilities: { experimentalApi: false },
    });
    this.send({ method: "initialized", params: {} });
  }
  async turn(threadId, text) {
    const r = await this.request("turn/start", {
      threadId,
      input: [{ type: "text", text, text_elements: [] }],
    });
    const tid = r.turn.id;
    await this.waitFor((m) => m.method === "turn/completed" && m.params.turn?.id === tid);
    return tid;
  }
  close() {
    this.p.kill("SIGTERM");
  }
}
