// B6 (+ B1 persistence): what the framed origin can persist, whether the token survives reload and a browser restart,
// whether the real app's WebSocket uses a signed link in the frame.   usage: b6.mjs <kind>
import { A, SHELL, frameOf, go, launch, out, signInUI, sleep, until } from "./lib.mjs";
const kind = process.argv[2] ?? "chromium";
const name = `b6-${kind}`;
let ctx = await launch(kind, name);
let page = await ctx.newPage();
const socks = [];
page.on("websocket", (w) => { const r = { url: w.url().replace(/(sig|uid)=[^&]+/g, "$1=…"), ev: 0 }; socks.push(r); w.on("framereceived", () => r.ev++); });
await signInUI(page, "a");
await sleep(5000);
out("real app WebSocket in frame", socks);
await go(page, `${SHELL}/w/a/embed-lab.html`);
await until(() => frameOf(page)?.url().includes("embed-lab"), 15000, "lab");
await sleep(1500);
try { await frameOf(page).click("#storage"); await sleep(800); out("storage in frame", await frameOf(page).evaluate(() => window.__lab.storage)); } catch (e) { out("storage in frame", "lab failed: " + e.message.split("\n")[0]); }
await go(page, `${SHELL}/w/a/inbox`); await sleep(6000);
out("real app WebSocket after /inbox", socks);
out("after shell navigation+reload: frame route", frameOf(page).url().replace(A, ""));
await ctx.close();
// browser restart with the same profile
process.env.KEEP_PROFILE = "1";
ctx = await launch(kind, name);
page = await ctx.newPage();
await go(page, `${SHELL}/w/a/inbox?nohand=1`); await sleep(4000);
out("after browser restart (shell does NOT hand the token back): token in frame storage", await frameOf(page).evaluate(() => { try { return !!localStorage.getItem("brownie.token"); } catch (e) { return String(e).slice(0, 50); } }));
out("... frame route", frameOf(page).url().replace(A, ""));
await go(page, `${SHELL}/w/a/inbox`); await sleep(4000);
out("after browser restart (same profile): frame route", frameOf(page).url().replace(A, ""));
out("after browser restart: token in frame storage", await frameOf(page).evaluate(() => !!localStorage.getItem("brownie.token")));
out("after browser restart: shell registry token", await page.evaluate(() => !!localStorage.getItem("tok-a")));
// token deleted from frame storage but present in the shell registry: shell re-supplies it (hello -> token)
await frameOf(page).evaluate(() => { try { localStorage.removeItem("brownie.token"); } catch {} });
await page.reload(); await sleep(4000);
out("frame storage wiped, shell hands the token back: frame route", frameOf(page).url().replace(A, ""));
await ctx.close();
