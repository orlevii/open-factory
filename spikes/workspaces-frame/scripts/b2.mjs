// B2: Google-style provider that refuses frames: popup from the frame, returns to the frame, completes sign-in.
import { A, SHELL, frameOf, launch, out, shellLog, sleep, until } from "./lib.mjs";
const kind = process.argv[2] ?? "chromium";
const ctx = await launch(kind, `b2-${kind}`);
const page = await ctx.newPage();
// the provider really refuses frames
const t = await ctx.newPage();
await t.goto("about:blank");
await t.setContent(`<iframe id=f src="https://oidc.localhost:3224/authorize?redirect_uri=x&state=y" width=300 height=100></iframe>`);
await sleep(2500);
out("provider framed directly", await Promise.all(t.frames().map(async (f) => ({ url: f.url().slice(0, 50), text: await f.evaluate(() => document.body?.innerText.slice(0, 40)).catch(() => "(no access)") }))));
await t.close();
await page.goto(`${SHELL}/w/a/${process.env.SBX ? "?sandbox=" + encodeURIComponent(process.env.SBX) : ""}`);
const fr = await until(() => { const f = frameOf(page); return f?.url().includes("/sign-in") && f; }, 20000, "sign-in");
const [pop] = await Promise.all([ctx.waitForEvent("page", { timeout: 10000 }), fr.click('[data-testid="oauth-popup"]')]);
await pop.waitForLoadState();
await sleep(500);
out("popup landed on", pop.url().slice(0, 80));
out("opener present in popup (frame opened it)", await pop.evaluate(() => !!window.opener));
await pop.click("#approve");
await sleep(2500); if (!pop.isClosed()) out("popup still open", { url: pop.url().slice(0, 90), text: (await pop.evaluate(() => document.body.innerText)).slice(0, 200) });
await until(() => pop.isClosed(), 5000, "popup closes itself");
out("popup closed itself", true);
await until(() => !frameOf(page).url().includes("/sign-in"), 15000, "frame signed in");
await sleep(1000);
const log = await shellLog(page);
out("shell got", log.map((m) => m.type + (m.hasToken ? "(token)" : "")));
out("framed route", frameOf(page).url());
out("framed /api/me with stored token", await frameOf(page).evaluate(async () => (await fetch("/api/me", { headers: { authorization: `Bearer ${localStorage.getItem("brownie.token")}` } })).status));
out("cookie jar for server", (await ctx.cookies(A)).map((c) => c.name));
// a hostile page must not receive the token: a popup posting to the frame from another origin is ignored
out("shell token stored", await page.evaluate(() => !!localStorage.getItem("tok-a")));
await ctx.close();
