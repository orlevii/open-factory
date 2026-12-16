// Test shell for the T-20 frame check. URL: /w/<id>/<path>; ?allow=...&sandbox=...&auth=cookie|token&embedx=0 tune the frame.
const SERVERS = { a: "https://a.localhost:3221", b: "https://b.localhost:3222" };
const V = 1;
window.__log = [];
const log = (m) => { window.__log.push(m); };
const q = new URLSearchParams(location.search);
const m = /^\/w\/([ab])(\/.*)?$/.exec(location.pathname);
const id = m ? m[1] : q.get("ws") || "a";
const server = SERVERS[id];
const inner = (m && m[2]) || "/";
const auth = q.get("auth");
const src = `${server}${inner}${inner.includes("?") ? "&" : "?"}embed=1${auth ? `&auth=${auth}` : ""}`;
const f = document.createElement("iframe");
f.id = "ws";
f.style.cssText = "width:100%;height:80vh;border:1px solid #888";
if (q.get("allow") !== null) f.allow = q.get("allow");
else f.allow = "clipboard-write; clipboard-read; fullscreen; notifications; push";
if (q.get("sandbox") !== null) f.setAttribute("sandbox", q.get("sandbox"));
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
    if (t && auth !== "cookie") f.contentWindow.postMessage({ brownie: V, type: "token", token: t }, server);
  } else if (d.type === "signed-in" && d.token) localStorage.setItem(`tok-${id}`, d.token);
  else if (d.type === "signed-out") localStorage.removeItem(`tok-${id}`);
  else if (d.type === "route") {
    const to = `/w/${id}${d.path}`;
    document.getElementById("path").textContent = to;
    if (to !== mirrored) { mirrored = to; history.pushState({ from: "frame" }, "", to + location.search.replace(/^\?(.*)$/, (s) => (d.path.includes("?") ? "" : s))); }
  }
});
document.getElementById("back").onclick = () => history.back();
addEventListener("popstate", () => {
  const mm = /^\/w\/[ab](\/.*)?$/.exec(location.pathname);
  mirrored = location.pathname;
  f.contentWindow.postMessage({ brownie: V, type: "navigate", path: (mm && mm[1]) || "/" }, server);
});
