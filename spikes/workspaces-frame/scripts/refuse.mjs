// frame-ancestors: server B allows only the shell origin; the same workspace framed from another site must be refused.
import { OTHER, SHELL, frameOf, go, launch, out, sleep } from "./lib.mjs";
const ctx = await launch(process.argv[2] ?? "chromium", "refuse");
for (const [label, origin] of [["allowed shell", SHELL], ["other site", OTHER]]) {
  const p = await ctx.newPage();
  const errs = [];
  p.on("console", (m) => { if (/frame|Refused|ancestor/i.test(m.text())) errs.push(m.text().slice(0, 140)); });
  await go(p, `${origin}/w/b/`); await sleep(3500);
  const f = frameOf(p);
  out(`server B framed by ${label}`, { frameUrl: f?.url().slice(0, 60), bodyChars: await f?.evaluate(() => document.body?.innerText.length).catch(() => "no access"), console: errs });
  await p.close();
}
await ctx.close(); process.exit(0);
