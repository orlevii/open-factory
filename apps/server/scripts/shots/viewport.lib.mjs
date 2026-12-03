// Shared by the viewport capture files: live Browser-view states on the shots server. Each state gets a fresh local
// agent ("Scout") whose viewport points at the test fake stream (src/viewports/testing/fake-stream.ts), fed a JPEG of
// a stand-in sign-in page; the previous shot's agent is archived first, so the sidebar shows one Scout. A second
// human (Ada) and other windows of Dana are scripted viewer sockets on the real route. `proxy` routes the page's own
// viewport socket through Playwright to recreate a race or a dropped connection; it never invents a server message.
import { chromium } from "playwright-core";
import WebSocket from "ws";
import { startFakeStream } from "../../src/viewports/testing/fake-stream.ts";

const PAGE = `<!doctype html><body style="margin:0;font:16px system-ui;background:#f4f6fb;display:grid;place-items:center;height:100vh">
<div style="background:#fff;border:1px solid #dde;border-radius:12px;padding:40px 48px;width:380px">
<div style="font-weight:700;font-size:28px;margin-bottom:24px">Example</div>
<div style="font-size:22px;font-weight:600;margin-bottom:20px">Sign in to your account</div>
<label style="font-size:13px;color:#556">Email or username</label>
<div style="border:1px solid #bbc;border-radius:6px;height:40px;margin:6px 0 16px"></div>
<label style="font-size:13px;color:#556">Password</label>
<div style="border:1px solid #bbc;border-radius:6px;height:40px;margin:6px 0 24px"></div>
<div style="background:#1d4ed8;color:#fff;border-radius:999px;text-align:center;padding:11px;font-weight:600">Next</div>
</div></body>`;
const TABS = {
  type: "tabs",
  tabs: [
    {
      active: true,
      tabId: "t1",
      type: "page",
      title: "Sign in to Example",
      url: "https://accounts.example.com/i/flow/login?redirect_after_login=%2Fhome",
    },
  ],
};

/** The remote page the fake stream shows: a stand-in sign-in form, rendered once. */
async function renderFrame() {
  const b = await chromium.launch();
  try {
    const p = await b.newPage({ viewport: { width: 1280, height: 800 } });
    await p.setContent(PAGE);
    return (await p.screenshot({ type: "jpeg", quality: 70 })).toString("base64");
  } finally {
    await b.close();
  }
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export function viewportKit() {
  let S;
  let ada = "";
  let jpeg = "";
  let n = 0;
  let current; // the agent the last shot used: archived when the next one starts
  const fakes = new Set();
  const socks = new Set();
  let seq = 0;

  const closeAll = async () => {
    for (const s of socks) s.ws.terminate();
    for (const f of fakes) await f.close().catch(() => {});
    fakes.clear();
  };

  const kit = {
    /** Session cookies: Ada's, and Dana's (the page's user) for her other windows. */
    get ada() {
      return ada;
    },
    get dana() {
      return S.cookie;
    },
    async init(s) {
      S = s;
      jpeg = await renderFrame();
      await s.credential({ name: "claude-main", harness: "claude", kind: "api_key" });
      const { link } = (await s.api("POST", "/api/invites", {})).json;
      const up = await fetch(`${s.base}/api/auth/sign-up/email`, {
        method: "POST",
        headers: { "content-type": "application/json", origin: s.base },
        body: JSON.stringify({
          name: "Ada Lovelace",
          handle: "ada",
          email: "ada@example.com",
          password: "shots-password-2",
          invite: new URL(link).searchParams.get("invite"),
        }),
      });
      if (!up.ok) throw new Error(`ada sign-up ${up.status}`);
      ada = up.headers
        .getSetCookie()
        .map((c) => c.split(";")[0])
        .join("; ");
      // Frames at 5 fps to every fake's clients.
      const pump = setInterval(() => {
        seq++;
        for (const f of fakes) {
          if (f.frames === false) continue;
          f.send({
            type: "frame",
            seq,
            data: jpeg,
            metadata: { deviceWidth: 1280, deviceHeight: 800 },
          });
          // The page once, to the first viewer only, as a stream reports it on a change: every later socket
          // (another person, another window, a reconnect) has it from the relay's last page.
          if (!f.tabsSent && f.clients() > 0) {
            f.tabsSent = true;
            f.send(TABS);
          }
        }
      }, 200);
      pump.unref();
      // The runner stops its server, then waits for the event loop: close the fakes once the server is gone.
      const watch = setInterval(() => {
        fetch(`${s.base}/api/me`).catch(() => {
          clearInterval(watch);
          void closeAll();
        });
      }, 2000);
    },

    /**
     * A fresh "Scout" (local, fake claude) with its viewport: `live` (frames), `silent` (a stream that never sends
     * status), `dead` (a port nothing listens on) or `none` (no viewport). Archives the previous shot's agent.
     */
    async agent(viewport = "live") {
      if (current) {
        for (const s of socks) if (s.ref === current.ref) s.ws.terminate();
        await S.api("POST", `/api/agents/${current.ref}/archive`, {}, [404, 409]);
        if (current.fake) {
          fakes.delete(current.fake);
          await current.fake.close().catch(() => {});
        }
      }
      n++;
      const { agent } = await S.agent({
        handle: `scout-${n}`,
        displayName: "Scout",
        description: "Signs in to vendor portals and files the weekly reports.",
        harness: "claude",
        credential: "claude-main",
        runtime: "local",
      });
      let fake;
      let port;
      if (viewport === "live" || viewport === "silent") {
        fake = await startFakeStream({ status: viewport === "live" });
        if (viewport === "silent") fake.frames = false;
        fakes.add(fake);
        port = fake.port;
      } else if (viewport === "dead") port = 1024 + ((n * 7919) % 50000); // nothing listens there (checked below)
      if (viewport === "dead") {
        const open = await fetch(`http://127.0.0.1:${port}/`).then(
          () => true,
          () => false,
        );
        if (open) throw new Error(`port ${port} is in use; pick another`);
      }
      // Its runtime isn't loaded yet, so the first load reads these columns, as after a register_viewport.
      if (port)
        await S.sql(
          `update agents set viewport_kind = 'agent-browser', viewport_port = ${port}, viewport_registered_at = now() where id = (select id from principals where ref = '${agent.ref}')`,
        );
      current = { ref: agent.ref, fake };
      return current;
    },

    /** A scripted viewer socket on the real route: Dana's other window (`S.cookie`) or Ada's (`kit.ada`). */
    sock(cookie, ref) {
      const base = S.base;
      const ws = new WebSocket(`${base.replace("http", "ws")}/api/agents/${ref}/viewport`, {
        headers: { cookie, origin: base },
      });
      const s = {
        ref,
        ws,
        msgs: [],
        send: (m) => ws.send(JSON.stringify(m)),
        async until(pred, ms = 15_000) {
          const end = Date.now() + ms;
          for (;;) {
            const m = s.msgs.find(pred);
            if (m) return m;
            if (Date.now() > end) throw new Error(`no matching viewport message in ${ms} ms`);
            await sleep(25);
          }
        },
      };
      socks.add(s);
      ws.on("message", (d) => {
        const m = JSON.parse(String(d));
        if (m.type === "frame") s.send({ type: "ack", seq: m.seq });
        else s.msgs.push(m);
      });
      ws.on("close", () => socks.delete(s));
      const keep = setInterval(() => {
        if (ws.readyState === ws.OPEN) s.send({ type: "keepalive" });
      }, 60_000);
      keep.unref();
      return new Promise((resolve, reject) => {
        ws.once("open", () => resolve(s));
        ws.once("error", reject);
      });
    },

    /**
     * Routes the page's viewport socket through Playwright: messages pass both ways unchanged, except server
     * `control` messages while `hold` is set (released by `release`); `drop()` closes both sides and refuses the
     * page's reconnects; `inject(m)` sends `m` on the page's own socket; `seen` keeps the server's messages but frames.
     */
    async proxy(page) {
      const ctl = { hold: false, held: [], page: null, server: null, refuse: false, seen: [] };
      await page.routeWebSocket(/\/api\/agents\/[^/]+\/viewport/, (ws) => {
        if (ctl.refuse) return void ws.close({ code: 4000, reason: "offline" });
        const server = ws.connectToServer();
        ctl.page = ws;
        ctl.server = server;
        server.onMessage((m) => {
          if (typeof m === "string" && !m.startsWith('{"type":"frame"'))
            ctl.seen.push(JSON.parse(m));
          if (ctl.hold && typeof m === "string" && m.includes('"type":"control"')) ctl.held.push(m);
          else ws.send(m);
        });
        ws.onMessage((m) => server.send(m));
      });
      ctl.release = () => {
        ctl.hold = false;
        for (const m of ctl.held.splice(0)) ctl.page?.send(m);
      };
      ctl.drop = () => {
        ctl.refuse = true;
        ctl.server?.close();
        ctl.page?.close({ code: 4000, reason: "offline" });
      };
      ctl.inject = (m) => ctl.server?.send(JSON.stringify(m));
      return ctl;
    },

    /** Opens an agent's view in the page and waits for it. */
    async open(page, ref, view = "browser") {
      await page.goto(`${S.base}/agents/${ref}/${view}`, { waitUntil: "load" });
      await page.locator("main").first().waitFor({ timeout: 15_000 });
    },
    /** Waits until the page's frame shows the stream (and has had time to draw a frame). */
    async live(page) {
      await page.locator("canvas[role=img]:not([hidden])").first().waitFor({ timeout: 15_000 });
      await sleep(600);
    },
    /** Switches the agent's view in the page without a reload (the socket stays): the header's view nav, or the
     *  ⋯ menu where the nav doesn't fit. */
    async view(page, label) {
      const link = page.getByRole("link", { name: label, exact: true }).first();
      if (await link.isVisible()) return link.click();
      await page.locator("button[aria-label='Actions for Scout']").first().click();
      const menu = page.locator("[role=menu], [role=dialog]").first();
      await menu
        .getByText(new RegExp(`^(Open )?${label}$`, "i"))
        .first()
        .click();
    },
    /** Only the shots named in SHOTS_ONLY (comma-separated), when set: re-runs one state without the rest. */
    only(shots) {
      const names = process.env.SHOTS_ONLY?.split(",").filter(Boolean);
      return names?.length ? shots.filter((x) => names.includes(x.name)) : shots;
    },
    async detail(ref) {
      return (await S.api("GET", `/api/agents/${ref}`)).json.agent;
    },
    /** Polls the agent's summary until `pred` holds. */
    async until(ref, pred, ms = 20_000) {
      const end = Date.now() + ms;
      for (;;) {
        const a = await kit.detail(ref);
        if (pred(a)) return a;
        if (Date.now() > end) throw new Error(`agent ${ref} never reached the state (${a.status})`);
        await sleep(200);
      }
    },
    message(ref, body) {
      return S.api("POST", "/api/messages", { to: [ref], body });
    },
  };
  return kit;
}

export const isControl = (you, phase) => (m) =>
  m.type === "control" && m.you === you && m.phase === phase;
