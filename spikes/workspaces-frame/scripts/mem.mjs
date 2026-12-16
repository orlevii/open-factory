// Memory per live frame (Chromium): 1..5 signed-in workspaces (distinct origins, same server) each showing the real inbox with its WebSocket.
// PSS summed over every browser process (from CDP SystemInfo.getProcessInfo + /proc/<pid>/smaps_rollup). usage: mem.mjs [frames]
import fs from "node:fs";
import { A, SHELL, pw, out, sleep } from "./lib.mjs";
const N = Number(process.argv[2] ?? 5);
const browser = await pw.chromium.launch({ headless: false, executablePath: "/home/ubuntu/.cache/ms-playwright/chromium-1255/chrome-linux-arm64/chrome", args: ["--ignore-certificate-errors", "--no-sandbox"] });
const cdp = await browser.newBrowserCDPSession();
const pss = (pid) => { try { return Number(/Pss:\s+(\d+)/.exec(fs.readFileSync(`/proc/${pid}/smaps_rollup`, "utf8"))[1]) / 1024; } catch { return 0; } };
const snapshot = async () => {
  const { processInfo } = await cdp.send("SystemInfo.getProcessInfo");
  const by = {};
  let total = 0;
  for (const p of processInfo) { const m = pss(p.id); by[p.type] = (by[p.type] ?? 0) + m; total += m; }
  return { totalMB: Math.round(total), procs: processInfo.length, byType: Object.fromEntries(Object.entries(by).map(([k, v]) => [k, Math.round(v)])) };
};
const ctx = await browser.newContext({ ignoreHTTPSErrors: true });
const ids = ["a", "c", "d", "e", "f"].slice(0, N);
const page = await ctx.newPage();
await page.goto(`${SHELL}/mem`);
out("baseline (shell only, empty tab)", await snapshot());
// the registry needs the real token: fetch one through the page (cert errors are ignored by the browser, not by node)
const real = await page.evaluate(async () => { const r = await fetch("https://a.localhost:3221/api/auth/sign-in/email", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ email: "oauth@example.com", password: "password-123" }) }); return r.headers.get("set-auth-token") ?? (await r.json()).token; }).catch((e) => String(e));
out("token fetched from page", real ? real.length : "none");
await page.evaluate(() => { const d = document.createElement("div"); d.id = "h"; d.style.cssText = "display:grid;grid-template-columns:repeat(5,1fr);height:90vh"; document.body.append(d); });
const results = [];
for (let i = 0; i < ids.length; i++) {
  const id = ids[i];
  // each frame gets its token via localStorage of ITS OWN origin: use the same handshake as the shell (hello -> token)
  await page.evaluate(async ({ id, t }) => {
    const host = `https://${id}.localhost:3221`;
    const f = document.createElement("iframe");
    f.setAttribute("sandbox", "allow-scripts allow-same-origin allow-forms allow-popups allow-popups-to-escape-sandbox allow-downloads allow-modals allow-storage-access-by-user-activation");
    f.src = `${host}/inbox?embed=1`;
    f.style.cssText = "width:100%;height:100%;border:0";
    addEventListener("message", (e) => { if (e.origin === host && e.data?.type === "hello") { e.source.postMessage({ brownie: 1, type: "hello-ack" }, host); e.source.postMessage({ brownie: 1, type: "token", token: t }, host); } });
    document.getElementById("h").append(f);
  }, { id, t: real });
  await sleep(9000);
  const s = await snapshot();
  const fs2 = page.frames().filter((f) => f !== page.mainFrame());
  const ok = [];
  for (const f of fs2) ok.push(f.url().replace(/https:\/\//, "").slice(0, 28) + " " + (await f.evaluate(() => document.title + "|" + document.body.innerText.length).catch(() => "?")));
  out("   frames", ok);
  results.push({ frames: i + 1, ...s });
  out(`live frames: ${i + 1}`, s);
}
const rss = (await page.evaluate(() => performance.memory?.usedJSHeapSize)) ?? null;
out("marginal MB per extra frame (avg over 2..N)", results.length > 1 ? Math.round((results.at(-1).totalMB - results[0].totalMB) / (results.length - 1)) : "n/a");
out("first frame cost (vs baseline incl. renderer)", results[0].totalMB);
await browser.close();
