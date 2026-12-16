// Test shell for the T-20 frame check. URL: /w/<id>/<path>; ?allow=...&sandbox=...&auth=cookie|token&embedx=0 tune the frame.
const SERVERS = { a: "https://a.localhost:3221", b: "https://b.localhost:3222", c: "https://c.localhost:3221", d: "https://d.localhost:3221", e: "https://e.localhost:3221", f: "https://f.localhost:3221" };
const V = 1;
if (location.pathname === "/mem") throw new Error("mem page: no frame (the script adds its own)");
window.__log = [];
const log = (m) => { window.__log.push(m); };
const q = new URLSearchParams(location.search);
const m = /^\/w\/([a-f])(\/.*)?$/.exec(location.pathname);
const id = m ? m[1] : q.get("ws") || "a";
const server = SERVERS[id];
const inner = ((m && m[2]) || q.get("path") || "/") + (m ? location.search.replace(/[?&](auth|plain|sandbox|allow)=[^&]*/g, "").replace(/^&/, "?") : "");
const auth = q.get("auth");
const src = `${server}${inner}${inner.includes("?") ? "&" : "?"}embed=1${auth ? `&auth=${auth}` : ""}`;
const f = document.createElement("iframe");
f.id = "ws";
f.style.cssText = "width:100%;height:80vh;border:1px solid #888";
// The markup the tech lead asked for (?plain=1: no sandbox/allow/referrerpolicy, for contrast).
if (!q.get("plain")) {
  f.setAttribute("sandbox", q.get("sandbox") ?? "allow-scripts allow-same-origin allow-forms allow-popups allow-popups-to-escape-sandbox allow-downloads allow-modals allow-storage-access-by-user-activation");
  f.allow = q.get("allow") ?? "clipboard-read; clipboard-write; fullscreen";
  f.referrerPolicy = "no-referrer";
}
f.src = src;
document.getElementById("host").append(f);
window.__frame = f;
let mirrored = location.pathname;
addEventListener("message", (e) => {
  if (e.origin !== server || e.source !== f.contentWindow) { log({ ignored: e.origin }); return; }
  const d = e.data;
  if (!d || d.brownie !== V) return;
  log({ type: d.type, path: d.path, hasToken: !!d.token });
  if (d.type === "hello") {
    const t = localStorage.getItem(`tok-${id}`);
    f.contentWindow.postMessage({ brownie: V, type: "hello-ack" }, server);
    if (t && auth !== "cookie" && q.get("nohand") !== "1") f.contentWindow.postMessage({ brownie: V, type: "token", token: t }, server);
  } else if (d.type === "signed-in" && d.token) localStorage.setItem(`tok-${id}`, d.token);
  else if (d.type === "signed-out") localStorage.removeItem(`tok-${id}`);
  else if (d.type === "route") {
    const to = `/w/${id}${d.path}`;
    document.getElementById("path").textContent = to;
    if (to !== mirrored) { mirrored = to; const keep = (location.search.match(/[?&](mirror=[^&]*)/) ?? [""])[0].replace(/^&/, "?"); history[q.get("mirror") === "replace" ? "replaceState" : "pushState"]({ from: "frame" }, "", to + (to.includes("?") ? keep.replace("?", "&") : keep)); }
  }
});
document.getElementById("back").onclick = () => history.back();
if (q.get("mirror") !== "replace") addEventListener("popstate", () => {
  const mm = /^\/w\/[a-f](\/.*)?$/.exec(location.pathname);
  mirrored = location.pathname;
  f.contentWindow.postMessage({ brownie: V, type: "navigate", path: (mm && mm[1]) || "/" }, server);
});
