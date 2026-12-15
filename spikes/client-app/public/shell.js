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
