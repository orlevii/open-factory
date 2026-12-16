// What a framed page sees for notifications when nothing is pre-granted (a real prompt can't be answered here).
import { SHELL, frameOf, go, launch, out, sleep, until } from "./lib.mjs";
const kind = process.argv[2];
const ctx = await launch(kind === "webkit" ? "webkit" : "chromium", `notif-${kind}`);
await ctx.clearPermissions().catch(() => {});
const page = await ctx.newPage();
await go(page, `${SHELL}/w/a/embed-lab.html`);
await until(() => frameOf(page)?.url().includes("embed-lab"), 15000, "lab");
await sleep(1500);
const fr = frameOf(page);
out("frame Notification.permission", await fr.evaluate(() => Notification.permission));
out("frame requestPermission() (3 s cap)", await fr.evaluate(() => Promise.race([Notification.requestPermission(), new Promise((r) => setTimeout(() => r("NO ANSWER in 3 s (prompt pending?)"), 3000))])));
out("top-level (shell) permission", await page.evaluate(() => Notification.permission));
await ctx.close(); process.exit(0);
