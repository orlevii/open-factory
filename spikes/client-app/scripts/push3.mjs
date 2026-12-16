import { createRequire } from "node:module";

const require = createRequire(
  "/home/ubuntu/projects/open-factory/.worktrees/client-spike/package.json",
);
const { chromium } = require("playwright-core");
const ctx = await chromium.launchPersistentContext("/tmp/dev-spike-client/profile-d2", {
  headless: false,
  permissions: ["notifications"],
});
const mk = async (id) => {
  const p = await ctx.newPage();
  await p.goto(`http://localhost:3220/w/${id}/`);
  await p.waitForTimeout(1200);
  await p.click("#enable");
  await p.waitForTimeout(6000);
  return p;
};
const pa = await mk("a"),
  pb = await mk("b");
console.log("A log:\n" + (await pa.textContent("#log")));
console.log("B log:\n" + (await pb.textContent("#log")));
// two registrations, different keys
const info = await pa.evaluate(async () =>
  (await navigator.serviceWorker.getRegistrations()).map((r) => ({ scope: r.scope })),
);
console.log("registrations:", JSON.stringify(info));
const keys = await pa.evaluate(async () =>
  Promise.all(
    (await navigator.serviceWorker.getRegistrations()).map(async (r) => {
      const s = await r.pushManager.getSubscription();
      return {
        scope: r.scope,
        endpointTail: s.endpoint.slice(-12),
        key: btoa(String.fromCharCode(...new Uint8Array(s.options.applicationServerKey))).slice(
          0,
          24,
        ),
      };
    }),
  ),
);
console.log("subs:", JSON.stringify(keys));
await pa.click("#send");
await pb.click("#send");
await pa.click("#send");
await pa.waitForTimeout(8000);
console.log(
  "A log after send:\n" + (await pa.textContent("#log")).split("\n").slice(-6).join("\n"),
);
console.log(
  "B log after send:\n" + (await pb.textContent("#log")).split("\n").slice(-6).join("\n"),
);
const shown = await pa.evaluate(async () =>
  Promise.all(
    (await navigator.serviceWorker.getRegistrations()).map(async (r) => ({
      scope: r.scope,
      notifs: (await r.getNotifications()).map((n) => n.title + "|" + n.data.url),
    })),
  ),
);
console.log("shown notifications:", JSON.stringify(shown));
const counts = await pa.evaluate(
  () =>
    new Promise((res) => {
      const r = indexedDB.open("spike-badge", 1);
      r.onsuccess = () => {
        const s = r.result.transaction("n").objectStore("n");
        const o = {};
        s.openCursor().onsuccess = (e) => {
          const c = e.target.result;
          if (c) {
            o[c.key] = c.value;
            c.continue();
          } else res(o);
        };
      };
    }),
);
console.log("badge counts per scope (IDB shared):", JSON.stringify(counts));
await ctx.close();
