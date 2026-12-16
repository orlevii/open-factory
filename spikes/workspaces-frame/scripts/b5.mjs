// B5: the second WebSocket (browser-view viewport socket) with a signed link minted from inside the frame.
// No agent exists on this throwaway server (creating one needs a paid credential check), so we compare the upgrade outcomes:
// signed link -> reaches the route's own check (404 agent_not_found), unsigned -> 401, tampered query -> 401. Real browser frames: /api/ws.
import { createRequire } from "node:module";
import { SHELL, frameOf, launch, out, signInUI, sleep } from "./lib.mjs";
const require = createRequire("/home/ubuntu/projects/open-factory/.worktrees/workspaces-check/apps/server/package.json");
const WebSocket = require("ws");
const kind = process.argv[2] ?? "chromium";
const ctx = await launch(kind, `b5-${kind}`);
const page = await ctx.newPage();
await signInUI(page, "a");
const fr = frameOf(page);
const signed = await fr.evaluate(async () => {
  const { signedPath } = await import("/src/lib/embed.ts").catch(() => ({}));
  const t = localStorage.getItem("brownie.token");
  const mint = async (u) => (await (await fetch("/api/links", { method: "POST", headers: { authorization: `Bearer ${t}`, "content-type": "application/json" }, body: JSON.stringify({ url: u }) })).json()).url;
  return { good: await mint("/api/agents/nope/viewport?maxFps=15"), ws: await mint("/api/ws") };
});
const tryWs = (path) => new Promise((res) => {
  const w = new WebSocket(`wss://a.localhost:3221${path}`, { origin: "https://a.localhost:3221", rejectUnauthorized: false });
  w.on("open", () => { res("open"); w.close(); });
  w.on("unexpected-response", (_r, resp) => res(`HTTP ${resp.statusCode}`));
  w.on("error", (e) => res(`error ${e.message}`));
});
out("viewport, signed link from the frame", await tryWs(signed.good));
out("viewport, same link with maxFps changed (query is signed)", await tryWs(signed.good.replace("maxFps=15", "maxFps=30")));
out("viewport, unsigned", await tryWs("/api/agents/nope/viewport?maxFps=15"));
out("/api/ws, signed", await tryWs(signed.ws));
out("/api/ws, unsigned", await tryWs("/api/ws"));
out("/api/ws, signed link wrong Origin (evil.localhost)", await new Promise((res) => { const w = new WebSocket(`wss://a.localhost:3221${signed.ws}`, { origin: "https://evil.localhost:3223", rejectUnauthorized: false }); w.on("open", () => { res("open"); w.close(); }); w.on("unexpected-response", (_r, r) => res(`HTTP ${r.statusCode}`)); w.on("error", (e) => res("error " + e.message)); }));
// expiry
await sleep(61000);
out("/api/ws, signed link after 61 s", await tryWs(signed.ws));
await ctx.close();
