// End-to-end: add two servers, open each workspace, enable push, ask each server to send its own test push.
// usage: node e2e.mjs <clientOrigin> <urlA> <urlB> <loginsFile>
import { createRequire } from "node:module";
import { readFileSync } from "node:fs";
const require = createRequire("/home/ubuntu/projects/open-factory/.worktrees/client-spike/package.json");
const { chromium } = require("playwright-core");
const [origin, urlA, urlB, loginsFile] = process.argv.slice(2);
const logins = Object.fromEntries(readFileSync(loginsFile, "utf8").trim().split("\n").map((l) => { const m = Object.fromEntries(l.split(" ").slice(1).map((kv) => kv.split("="))); return [l.split(" ")[0], m]; }));
const ctx = await chromium.launchPersistentContext("/tmp/dev-spike-client/profile-e2e", { headless: false, permissions: ["notifications"] });
const page = await ctx.newPage();
const ids = {};
for (const [k, url] of [["a", urlA], ["b", urlB]]) {
  await page.goto(`${origin}/servers.html`);
  await page.fill("[name=url]", url); await page.fill("[name=email]", logins[k].email); await page.fill("[name=password]", logins[k].password);
  await page.click("button"); await page.waitForSelector("#out a");
  ids[k] = (await page.getAttribute("#out a", "href")).split("/")[2]; console.log(k, "->", ids[k], await page.textContent("#out"));
}
const shown = {};
for (const k of ["a", "b"]) {
  const p = await ctx.newPage(); p.on("pageerror", (e) => console.log("pageerror", e.message.slice(0, 150)));
  await p.goto(`${origin}/s/${ids[k]}/`); await p.waitForSelector("#nb-on", { timeout: 30000 }); await p.waitForTimeout(3000);
  console.log(k, "page:", (await p.innerText("body")).replace(/\s+/g, " ").slice(0, 90));
  await p.click("#nb-on"); await p.waitForTimeout(6000); console.log(k, "bar:", await p.textContent("#nb-msg"));
  await p.click("#nb-test"); await p.waitForTimeout(6000); console.log(k, "bar:", await p.textContent("#nb-msg"));
  shown[k] = await p.evaluate(async (id) => { const r = await navigator.serviceWorker.getRegistration(`/s/${id}/`); const s = await r.pushManager.getSubscription(); return { scope: r.scope, key: btoa(String.fromCharCode(...new Uint8Array(s.options.applicationServerKey))).slice(0, 16), notifs: (await r.getNotifications()).map((n) => `${n.title}|${n.data.url}`) }; }, ids[k]);
}
console.log(JSON.stringify(shown, null, 1));
await ctx.close();
