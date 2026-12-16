// Test shell (the "client origin"): static pages, no framework. usage: node shell-server.mjs <backendPort> <pageDir>
// Every path that is not a file serves index.html (so /w/<id>/<path> deep links work). Workers: no-store.
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
const [port, dir] = process.argv.slice(2);
const types = { ".html": "text/html", ".js": "text/javascript", ".webmanifest": "application/manifest+json" };
http
  .createServer((req, res) => {
    const p = new URL(req.url, "http://x").pathname;
    let f = path.join(dir, p);
    if (!f.startsWith(dir) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) f = path.join(dir, "index.html");
    res.writeHead(200, {
      "content-type": types[path.extname(f)] ?? "application/octet-stream",
      "cache-control": "no-store",
      "service-worker-allowed": "/",
      // the shell's own policy: it may frame only the workspaces' servers
      "content-security-policy": "frame-src https://a.localhost:3221 https://b.localhost:3222",
    });
    fs.createReadStream(f).pipe(res);
  })
  .listen(Number(port), "127.0.0.1");
