// A: push per scope inside one shell origin, two real servers with different VAPID keys, server pushes directly (Chromium, headed, persistent profile).
import { SHELL, launch, out, sleep, until } from "./lib.mjs";
const ctx = await launch("chromium", "push-a");
await ctx.grantPermissions(["notifications"], { origin: SHELL });
const page = await ctx.newPage();
page.on("console", (m) => { if (m.type() === "error") out("console.error", m.text().slice(0, 150)); });
await page.goto(`${SHELL}/push.html`);
for (const id of ["a", "b"]) { await page.evaluate((i) => signIn(i), id); await page.evaluate((i) => prepare(i), id); }
const subs = {};
for (const id of ["a", "b"]) {
  try { subs[id] = await page.evaluate((i) => enable(i), id); } catch (e) { out("enable " + id, "FAILED " + e.message.split("\n")[0]); }
  out(`enable ${id}`, { ...subs[id], endpoint: undefined });
}
out("registrations (scopes in one origin)", await page.evaluate(() => regs()));
if (subs.a && subs.b) {
  out("distinct VAPID keys (first bytes)", { a: subs.a.keyHead, b: subs.b.keyHead });
  for (const [id, n] of [["a", 1], ["b", 1], ["a", 1]]) {
    for (let i = 0; i < n; i++) out(`server ${id} /api/push/test (server -> push service -> shell SW)`, await page.evaluate(([i, e]) => sendTest(i, e), [id, subs[id].endpoint]));
    await sleep(2500);
  }
  await sleep(3000);
  out("SW messages received (which scope's worker handled each push)", await page.evaluate(() => window.__push.got.map((g) => g.id + ":" + g.scope.replace(location.origin, ""))));
  out("per-scope unread in shared IndexedDB, summed for badge", await page.evaluate(() => badge()));
  out("setAppBadge result in worker", await page.evaluate(async () => { const r = await navigator.serviceWorker.getRegistration("/w/a/"); return "setAppBadge" in navigator ? "API present" : "absent"; }));
  // a wrong-workspace push: server B's subscription endpoint handed to server A (A would push with A's key to B's endpoint)
  out("server A told to push to B's endpoint", await page.evaluate(([e]) => sendTest("a", e), [subs.b.endpoint]));
  await sleep(3000);
  out("... which worker got it", await page.evaluate(() => window.__push.got.slice(-1).map((g) => g.id)));
}
await ctx.close();
