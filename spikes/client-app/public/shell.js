// Client shell: one workspace per path scope (/s/<id>/). Picks the release build that matches the server's
// reported version, sets the runtime config, then injects that build's index.html (head tags + module script).
const id = location.pathname.split("/")[2];
const servers = JSON.parse(localStorage.getItem("servers") ?? "{}");
const root = document.getElementById("root");
const s = servers[id];
if (!s) {
  root.textContent = `Unknown workspace "${id}". Add it at /add.html`;
  throw new Error("unknown workspace");
}
const status = await (await fetch(`${s.url}/api/status`)).json();
const index = await (await fetch("/builds/index.json")).json();
const build = index.releases.includes(status.version) ? status.version : "main";
console.log(`[shell] ${id}: server ${s.url} reports ${status.version} -> build ${build}`);
document.title = `Workspace ${id} (${build})`;
window.__BROWNIE__ = { apiBase: s.url, basePath: `/s/${id}`, token: s.token };
const html = await (await fetch(`/builds/${build}/index.html`)).text();
const doc = new DOMParser().parseFromString(html, "text/html");
for (const el of [...doc.head.children]) {
  if (el.tagName === "LINK" && el.rel === "manifest") continue; // the client shell owns the manifest
  if (el.tagName === "TITLE") continue;
  if (el.tagName === "SCRIPT") {
    const n = document.createElement("script");
    if (el.type) n.type = el.type;
    if (el.src) n.src = el.getAttribute("src");
    else n.textContent = el.textContent;
    document.head.append(n);
    continue;
  }
  document.head.append(document.importNode(el, true));
}
root.id = "shell-gone";
root.remove();
const body = doc.body;
for (const el of [...body.children]) {
  if (el.tagName === "SCRIPT") {
    const n = document.createElement("script");
    if (el.type) n.type = el.type;
    n.src = el.getAttribute("src");
    document.body.append(n);
  } else document.body.append(document.importNode(el, true));
}

// --- spike: notification bar (this server's own VAPID key, a worker and subscription per scope) ---
const bar = document.createElement("div");
bar.style.cssText = "position:fixed;right:8px;bottom:8px;z-index:99999;font:13px system-ui;background:#222;color:#fff;padding:8px;border-radius:8px;max-width:78vw;display:grid;gap:6px";
bar.innerHTML = `<div id=nb-msg>${id} · ${build}</div><div style="display:flex;gap:6px;flex-wrap:wrap"><button id=nb-on>Enable notifications</button><button id=nb-test>Server test push</button><a href="/servers.html" style="color:#9cf;align-self:center">Servers</a></div>`;
document.body.append(bar);
const say = (t) => { document.getElementById("nb-msg").textContent = `${id} · ${build} · ${t}`; };
const hdr = { authorization: `Bearer ${s.token}`, "content-type": "application/json" };
const b64 = (x) => Uint8Array.from(atob(x.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));
const reg = async () => { const r = await navigator.serviceWorker.register(`/s/${id}/sw.js?v=${new URL(import.meta.url).searchParams.get("v")}`, { scope: `/s/${id}/` }); await navigator.serviceWorker.ready; return navigator.serviceWorker.getRegistration(`/s/${id}/`); };
// WebKit only lets pushManager.subscribe() run inside the tap's user gesture, so everything async happens on load
// (worker registration, the server's VAPID key, any stale subscription) and the click calls subscribe() first.
let pre = null;
const prepare = async () => {
  const r = await reg();
  const { publicKey } = await (await fetch(`${s.url}/api/push/key`, { headers: hdr })).json();
  let sub = await r.pushManager.getSubscription();
  if (sub && btoa(String.fromCharCode(...new Uint8Array(sub.options.applicationServerKey))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "") !== publicKey) { await sub.unsubscribe(); sub = null; }
  return { r, publicKey, sub };
};
const ready = prepare().then((v) => { pre = v; say(v.sub ? "ready (already subscribed on this device)" : "ready"); }).catch((e) => say(`prepare failed: ${e.name}: ${e.message}`));
document.getElementById("nb-on").onclick = () => {
  if (!pre) return say("still preparing, tap again in a moment");
  // First call in the handler, no await before it. Safari/Chrome show the permission prompt from subscribe itself.
  const subscribing = pre.sub ? Promise.resolve(pre.sub) : pre.r.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64(pre.publicKey) });
  subscribing.then(async (sub) => {
    const j = sub.toJSON();
    const res = await fetch(`${s.url}/api/push/subscriptions`, { method: "POST", headers: hdr, body: JSON.stringify({ endpoint: j.endpoint, keys: j.keys, deviceName: `client ${id}`, timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone }) });
    say(res.ok ? `subscribed (${new URL(j.endpoint).host})` : `server refused subscription: ${res.status}`);
  }).catch((e) => say(`ERROR ${e.name}: ${e.message}`));
};
document.getElementById("nb-test").onclick = async () => {
  try {
    const r = await reg(); const sub = await r.pushManager.getSubscription(); if (!sub) return say("enable notifications first");
    const res = await fetch(`${s.url}/api/push/test`, { method: "POST", headers: hdr, body: JSON.stringify({ endpoint: sub.endpoint }) });
    say(`server sent test push: HTTP ${res.status}`);
  } catch (e) { say(`ERROR ${e.name}: ${e.message}`); }
};
navigator.serviceWorker.getRegistration(`/s/${id}/`).then((r) => r?.active && r.active.postMessage({ type: "clear" })); // opening the workspace clears its unread count
