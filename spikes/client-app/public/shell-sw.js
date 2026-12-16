// Per-workspace service worker for the hosted client shell. Registered at /s/<id>/sw.js with scope /s/<id>/.
// Handles the server's own push payload ({title, body, tag, url, itemIds}); `url` is a server path, so it is
// prefixed with this workspace's base. Unread counts per workspace live in IndexedDB (shared per origin); the
// app badge shows their sum.
const ID = new URL(self.registration.scope).pathname.split("/")[2];
const BASE = `/s/${ID}`;
const idb = () => new Promise((res, rej) => { const r = indexedDB.open("shell-badge", 1); r.onupgradeneeded = () => r.result.createObjectStore("n"); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
const all = async () => { const db = await idb(); return new Promise((res) => { const o = {}; db.transaction("n").objectStore("n").openCursor().onsuccess = (e) => { const c = e.target.result; if (c) { o[c.key] = c.value; c.continue(); } else res(o); }; }); };
async function setCount(n) {
  const cur = await all(); cur[ID] = n; const db = await idb();
  await new Promise((res) => { const tx = db.transaction("n", "readwrite"); tx.objectStore("n").put(n, ID); tx.oncomplete = res; });
  const sum = Object.values(cur).reduce((a, b) => a + b, 0);
  try { sum > 0 ? await self.navigator.setAppBadge(sum) : await self.navigator.clearAppBadge(); } catch {}
  return cur;
}
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (e) => e.waitUntil(self.clients.claim()));
const path = (u) => (typeof u === "string" && u.startsWith("/") && !u.startsWith("//") ? u : "/");
self.addEventListener("push", (event) => {
  let p = {}; try { p = event.data ? event.data.json() : {}; } catch {}
  if (p.type === "dismiss") return; // never flagged dismissable, so the server does not send these
  event.waitUntil((async () => {
    await self.registration.showNotification(`${p.title || "Brownie"} · ${ID}`, {
      body: p.body || "New activity", icon: "/icon-192.png", tag: p.tag || undefined,
      data: { url: `${BASE}${path(p.url)}` },
    });
    await setCount(((await all())[ID] ?? 0) + 1);
  })());
});
self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const url = new URL(event.notification.data.url, self.location.origin).href;
  event.waitUntil((async () => {
    const cs = await self.clients.matchAll({ includeUncontrolled: true, type: "window" });
    const inScope = cs.find((c) => c.url.startsWith(self.registration.scope));
    if (inScope) { try { await inScope.navigate(url); } catch {} return void (await inScope.focus()); }
    await self.clients.openWindow(url);
  })());
});
self.addEventListener("message", (e) => { if (e.data?.type === "clear") e.waitUntil(setCount(0)); });
