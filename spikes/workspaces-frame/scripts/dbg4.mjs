import { SHELL, frameOf, launch, out, signInUI, sleep } from "./lib.mjs";
const ctx = await launch("webkit", "dbg4");
const page = await ctx.newPage();
page.on("crash", () => out("PAGE CRASH", ""));
page.on("console", (m) => out("console", m.text().slice(0, 150)));
await signInUI(page, "a");
await sleep(4000);
out("frame url", frameOf(page)?.url());
out("alive", await page.evaluate(() => document.title).catch((e) => "dead " + e.message.slice(0, 80)));
try { await page.goto(`${SHELL}/w/a/embed-lab.html`, { timeout: 15000 }); out("goto", "ok"); } catch (e) { out("goto", e.message.split("\n")[0]); }
await ctx.close();
