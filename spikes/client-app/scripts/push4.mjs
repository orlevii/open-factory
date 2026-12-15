import { createRequire } from "node:module";

const require = createRequire(
  "/home/ubuntu/projects/open-factory/.worktrees/client-spike/package.json",
);
const { chromium } = require("playwright-core");
const ctx = await chromium.launchPersistentContext("/tmp/dev-spike-client/profile-d3", {
  headless: false,
  permissions: ["notifications"],
});
const p = await ctx.newPage();
await p.goto("http://localhost:3220/w/a/");
await p.waitForTimeout(1200);
await p.click("#enable");
await p.waitForTimeout(5000);
for (const q of ["", "?as=b"])
  console.log(
    "send to scope a signed with key",
    q ? "B (wrong)" : "A (right)",
    "->",
    await p.evaluate(async (q) => {
      const r = await fetch("/send/a" + q, { method: "POST", body: "{}" });
      return r.status + " " + (await r.text()).slice(0, 200);
    }, q),
  );
await ctx.close();
