// Shared by both scope service workers (each sw.js sets SCOPE_ID then importScripts this file).
// IndexedDB is per origin, so both workers see one "unread" store; the badge is the SUM across scopes.
const DB = "spike-badge";
const idb = () =>
  new Promise((res, rej) => {
    const r = indexedDB.open(DB, 1);
    r.onupgradeneeded = () => r.result.createObjectStore("n");
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });
const kv = async (mode, fn) => {
  const db = await idb();
  return new Promise((res, rej) => {
    const tx = db.transaction("n", mode);
    const out = fn(tx.objectStore("n"));
    tx.oncomplete = () => res(out.result);
    tx.onerror = () => rej(tx.error);
  });
};
const getAll = async () => {
  const db = await idb();
  return new Promise((res) => {
    const s = db.transaction("n").objectStore("n");
    const o = {};
    const c = s.openCursor();
    c.onsuccess = () => {
      const cur = c.result;
      if (cur) {
        o[cur.key] = cur.value;
        cur.continue();
      } else res(o);
    };
  });
};
async function bump(id, by) {
  const all = await getAll();
  const next = by === 0 ? 0 : (all[id] ?? 0) + by;
  await kv("readwrite", (s) => s.put(next, id));
  const sum = Object.values({ ...all, [id]: next }).reduce((a, b) => a + b, 0);
  try {
    if (sum > 0) await self.navigator.setAppBadge(sum);
    else await self.navigator.clearAppBadge();
  } catch (e) {
    return "badge-error:" + e.name;
  }
  return sum;
}

self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (e) => e.waitUntil(self.clients.claim()));
self.addEventListener("push", (event) => {
  let p = {};
  try {
    p = event.data ? event.data.json() : {};
  } catch {}
  event.waitUntil(
    (async () => {
      await self.registration.showNotification(p.title || "Workspace " + SCOPE_ID.toUpperCase(), {
        body: p.body || "push",
        // the server's payload url is a server path ("/inbox"): prefix this workspace's route in the shell
        data: { url: `/w/${SCOPE_ID}${p.url || "/"}`, id: SCOPE_ID },
        tag: "t-" + SCOPE_ID + "-" + Date.now(),
      });
      await bump(SCOPE_ID, 1);
      const cs = await self.clients.matchAll({ includeUncontrolled: true, type: "window" });
      cs.forEach((c) =>
        c.postMessage({ type: "pushed", id: SCOPE_ID, scope: self.registration.scope }),
      );
    })(),
  );
});
self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const url = new URL(event.notification.data.url, self.location.origin).href;
  event.waitUntil(
    (async () => {
      const cs = await self.clients.matchAll({ includeUncontrolled: true, type: "window" });
      // Prefer a window already inside this workspace's scope; else reuse any window of the app and navigate it.
      const target = cs.find((c) => c.url.startsWith(self.registration.scope));
      if (target) {
        await target.focus();
        target.postMessage({ type: "clicked", url });
        return;
      }
      if (cs[0]) {
        try {
          const n = await cs[0].navigate(url);
          if (n) return void (await n.focus());
        } catch {}
      }
      await self.clients.openWindow(url);
    })(),
  );
});
self.addEventListener("message", (e) => {
  if (e.data?.type === "clear") e.waitUntil(bump(SCOPE_ID, 0));
});
