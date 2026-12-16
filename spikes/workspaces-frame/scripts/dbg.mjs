import { A, SHELL, frameOf, launch, out, sleep, until } from "./lib.mjs";
const kind = process.argv[2] ?? "chromium-3pcd";
const ctx = await launch(kind, "dbg");
const page = await ctx.newPage();
page.on("response", async (r) => { if (r.url().includes("/api/me") || r.url().includes("sign-in/email")) out(`resp ${r.status()}`, r.url().slice(0, 80)); });
page.on("requestfailed", (r) => out("reqfailed", r.url().slice(0, 80) + " " + r.failure()?.errorText));
await page.goto(`${SHELL}/w/a/?auth=cookie`);
const fr0 = await until(() => { const f = frameOf(page); return f?.url().includes("/sign-in") && f; }, 20000, "sign-in");
await fr0.fill('input[name="email"]', "oauth@example.com");
await fr0.fill('input[name="password"]', "password-123");
await fr0.click('button[type="submit"]');
await sleep(3000);
await page.goto(`${SHELL}/w/a/embed-lab.html?auth=cookie`);
await sleep(3000);
const fr = frameOf(page);
for (const id of ["dl", "dl-blank"]) {
  try { const [d] = await Promise.all([page.waitForEvent("download", { timeout: 6000 }), fr.click(`#${id}`)]); out(id, { f: await d.failure(), url: d.url().slice(0, 60) }); } catch (e) { out(id, "FAILED"); }
}
await ctx.close();
