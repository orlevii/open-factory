import { createRequire } from "node:module";

const require = createRequire(
  "/home/ubuntu/projects/open-factory/.worktrees/client-spike/package.json",
);
const { chromium } = require("playwright-core");
const browser = await chromium.launch();
const ctx = await browser.newContext();
const add = async (id, url, email) => {
  const p = await ctx.newPage();
  await p.goto("http://localhost:3220/add.html");
  await p.fill("[name=id]", id);
  await p.fill("[name=url]", url);
  await p.fill("[name=email]", email);
  await p.fill("[name=password]", "password-12345");
  await p.click("button");
  await p.waitForSelector("#out a");
  console.log(await p.textContent("#out"));
  await p.close();
};
await add("a", "http://localhost:3218", "a@example.test");
await add("b", "http://localhost:3219", "b@example.test");
for (const id of ["a", "b"]) {
  const p = await ctx.newPage();
  const reqs = new Set();
  const ws = [];
  p.on("console", (m) => {
    if (m.text().startsWith("[shell]")) console.log(m.text());
  });
  p.on("pageerror", (e) => console.log("pageerror", e.message.slice(0, 200)));
  p.on("request", (r) => {
    const u = new URL(r.url());
    if (u.pathname.startsWith("/api/") || u.pathname.startsWith("/builds/"))
      reqs.add(
        `${r.method()} ${u.origin}${u.pathname.replace(/assets\/.*/, "assets/…")} auth=${r.headers()["authorization"] ? "bearer" : "none"}`,
      );
  });
  p.on("websocket", (w) => {
    ws.push(
      w
        .url()
        .replace(/sig=[^&]*/, "sig=…")
        .replace(/uid=[^&]*/, "uid=…"),
    );
  });
  await p.goto(`http://localhost:3220/s/${id}/`);
  await p.waitForTimeout(5000);
  console.log(`--- /s/${id}/ -> url now ${p.url()} title="${await p.title()}"`);
  console.log([...reqs].sort().join("\n"));
  console.log("websockets:", JSON.stringify(ws));
  console.log("text:", (await p.innerText("body")).replace(/\s+/g, " ").slice(0, 160));
  await p.screenshot({ path: `/tmp/dev-spike-client/shot-${id}.png` });
}
await browser.close();
