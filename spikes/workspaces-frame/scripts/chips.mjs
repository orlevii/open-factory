// CHIPS (partitioned cookie) check. Server must run with SPIKE_CHIPS=1 (restart.sh chips). usage: chips.mjs <browser>
import { A, B, OTHER, SHELL, frameOf, launch, out, sleep, until } from "./lib.mjs";
const kind = process.argv[2] ?? "chromium";
const ctx = await launch(kind, `chips-${kind}`);
const page = await ctx.newPage();
const signinHeaders = [];
page.on("response", async (r) => { if (r.url().includes("/api/auth/sign-in/email")) signinHeaders.push((await r.allHeaders())["set-cookie"] ?? "(none)"); });
const wsSeen = [];
page.on("websocket", (w) => { const r = { url: w.url().replace(/sig=[^&]+/, "sig=…"), ev: [] }; wsSeen.push(r); w.on("framereceived", () => r.ev.push("frame")); w.on("close", () => r.ev.push("close")); });
// 1. sign in inside the frame, cookie-only mode (?auth=cookie: no bearer in the framed UI, no signed links)
await page.goto(`${SHELL}/w/a/?auth=cookie`);
const fr0 = await until(() => { const f = frameOf(page); return f?.url().includes("/sign-in") && f; }, 20000, "sign-in");
await fr0.fill('input[name="email"]', "oauth@example.com");
await fr0.fill('input[name="password"]', "password-123");
await fr0.click('button[type="submit"]');
await until(() => !frameOf(page)?.url().includes("/sign-in"), 20000, "signed in");
await sleep(1500);
out("1. Set-Cookie on sign-in response", signinHeaders);
out("1. cookie jar", (await ctx.cookies(A)).map((c) => ({ n: c.name, sameSite: c.sameSite, secure: c.secure, httpOnly: c.httpOnly, partitionKey: c.partitionKey ?? null })));
out("1. framed UI route", frameOf(page).url());
out("1. frame localStorage token (must be empty)", await frameOf(page).evaluate(() => localStorage.getItem("brownie.token")));
// 2. img, download, ws inside the frame (lab page, cookie only)
await page.goto(`${SHELL}/w/a/embed-lab.html?auth=cookie`);
await until(() => frameOf(page)?.url().includes("embed-lab"), 15000, "lab");
await sleep(2500);
let fr = frameOf(page);
out("2. <img> (cookie only)", await fr.evaluate(() => window.__lab.img));
out("2. fetch /api/me with credentials, no header", await fr.evaluate(async () => (await fetch("/api/me", { credentials: "include" })).status));
try { const [d] = await Promise.all([page.waitForEvent("download", { timeout: 6000 }), fr.click("#dl")]); out("2. download", { name: d.suggestedFilename(), failure: await d.failure() }); } catch (e) { out("2. download", "FAILED " + e.message.split("\n")[0]); }
await fr.click("#ws"); await sleep(1500);
out("2. /api/ws (cookie in handshake)", await fr.evaluate(() => window.__lab.ws));
// 3. reload the shell
await page.reload(); await sleep(3500);
fr = frameOf(page);
out("3. after shell reload still signed in (/api/me)", await fr.evaluate(async () => (await fetch("/api/me", { credentials: "include" })).status));
// the real app WebSocket (no lab): load the app route and watch for /api/ws
await page.goto(`${SHELL}/w/a/inbox?auth=cookie`); await sleep(5000);
out("3. real app route", frameOf(page).url());
out("3. real app /api/ws frames", wsSeen.filter((w) => w.url.includes("/api/ws")).map((w) => ({ plain: !w.url.includes("sig="), ev: w.ev.slice(0, 3) })));
// 5. isolation
await ctx.newPage().then(async (p) => {
  await p.goto(`${A}/api/me`); out("5. same server opened top-level /api/me", await p.evaluate(() => document.body.innerText.slice(0, 80)));
  await p.close();
});
const p2 = await ctx.newPage();
await p2.goto(`${OTHER}/w/a/embed-lab.html?auth=cookie`);
await until(() => frameOf(p2)?.url().includes("embed-lab"), 15000, "lab via other");
await sleep(1500);
out("5. same server framed by different allowed site: /api/me", await frameOf(p2).evaluate(async () => (await fetch("/api/me", { credentials: "include" })).status));
out("5. ... and /api/ws", await frameOf(p2).evaluate(async () => { document.getElementById("ws").click(); await new Promise((r) => setTimeout(r, 1500)); return window.__lab.ws; }));
const p3 = await ctx.newPage();
await p3.goto(`${OTHER}/w/b/`); await sleep(3000);
out("5. server B (allows only the shell) framed by other site: frame url", frameOf(p3)?.url() ?? "none");
await ctx.close();
