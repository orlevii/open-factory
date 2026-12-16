// Spike: static "client origin" plus a tiny push sender. Usage: node serve.mjs <port> <keysFile>
// Serves ./public. /w/<id>/... falls back to public/w/index.html is NOT used; each scope has its own dir.

import { existsSync } from "node:fs";
import { readdir, readFile, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

// web-push is a dependency of apps/server; resolve it from there.
const webpush = createRequire(new URL("../../apps/server/package.json", import.meta.url))(
  "web-push",
);

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "public");
const port = Number(process.argv[2] ?? 3220);
const keysFile = process.argv[3] ?? "/tmp/dev-spike-client/vapid.json";
if (!existsSync(keysFile)) {
  await writeFile(
    keysFile,
    JSON.stringify({ a: webpush.generateVAPIDKeys(), b: webpush.generateVAPIDKeys() }),
  );
}
const keys = JSON.parse(await readFile(keysFile, "utf8"));
const buildsDir = process.argv[4] ?? "/tmp/dev-spike-client/builds";
const subs = { a: null, b: null };
const types = {
  ".css": "text/css",
  ".woff2": "font/woff2",
  ".woff": "font/woff",
  ".ico": "image/x-icon",
  ".map": "application/json",
  ".txt": "text/plain",
  ".html": "text/html",
  ".js": "text/javascript",
  ".json": "application/json",
  ".webmanifest": "application/manifest+json",
  ".svg": "image/svg+xml",
  ".png": "image/png",
};
// PNG icons are rendered on request so no binary is committed.
const resvg = createRequire(new URL("../../apps/web/package.json", import.meta.url))(
  "@resvg/resvg-js",
);
const iconSvg = (n) =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="${n}" height="${n}" viewBox="0 0 100 100"><rect width="100" height="100" fill="#15171A"/><circle cx="50" cy="50" r="34" fill="#C0702A"/></svg>`;
const body = (req) =>
  new Promise((r) => {
    let s = "";
    req.on("data", (c) => (s += c));
    req.on("end", () => r(s));
  });

const V = Date.now(); // cache-buster: edge caches key on the URL, so assets the shell loads carry it
createServer(async (req, res) => {
  res.setHeader("cache-control", "no-store");
  const url = new URL(req.url, "http://x");
  const m = url.pathname.match(/^\/(key|sub|send)\/(a|b)$/);
  if (m) {
    const [, op, id] = m;
    const signer = keys[url.searchParams.get("as") ?? id]; // ?as=b signs a push for scope a with b's key (negative test)
    res.setHeader("content-type", "application/json");
    if (op === "key") return res.end(JSON.stringify({ key: keys[id].publicKey }));
    if (op === "sub") {
      subs[id] = JSON.parse(await body(req));
      return res.end("{}");
    }
    if (!subs[id]) {
      res.statusCode = 409;
      return res.end('{"error":"no subscription"}');
    }
    try {
      const p = JSON.parse((await body(req)) || "{}");
      const r = await webpush.sendNotification(
        subs[id],
        JSON.stringify({
          title: `Workspace ${id.toUpperCase()}`,
          body: p.body ?? "test push",
          url: `/w/${id}/?from=push`,
          badge: 1,
        }),
        {
          vapidDetails: {
            subject: "mailto:spike@example.invalid",
            publicKey: keys[id].publicKey,
            privateKey: keys[id].privateKey,
          },
          TTL: 60,
        },
      );
      return res.end(
        JSON.stringify({ status: r.statusCode, endpointHost: new URL(subs[id].endpoint).host }),
      );
    } catch (e) {
      res.statusCode = 502;
      return res.end(
        JSON.stringify({ error: String(e.message), status: e.statusCode, body: e.body }),
      );
    }
  }
  // Release builds live under /builds/<version>/; /builds/index.json lists them (main is always the fallback).
  if (url.pathname === "/builds/index.json") {
    const names = (await readdir(buildsDir)).filter((n) => n !== "index.json");
    res.setHeader("content-type", "application/json");
    return res.end(
      JSON.stringify({ releases: names.filter((n) => n !== "main"), main: names.includes("main") }),
    );
  }
  const bm = url.pathname.match(/^\/builds\/(.+)$/);
  if (bm && !bm[1].includes("..")) {
    try {
      const data = await readFile(path.join(buildsDir, bm[1]));
      res.setHeader("content-type", types[path.extname(bm[1])] ?? "application/octet-stream");
      return res.end(data);
    } catch {
      res.statusCode = 404;
      return res.end("not found");
    }
  }
  if (/^\/s\/[^/]+\/sw\.js$/.test(url.pathname)) { res.setHeader("content-type", "text/javascript"); return res.end(await readFile(path.join(root, "shell-sw.js"))); }
  // Every /s/<id>/... URL is the client shell (SPA fallback).
  if (/^\/s\/[^/]+\//.test(url.pathname)) {
    res.setHeader("content-type", "text/html");
    return res.end((await readFile(path.join(root, "shell.html"), "utf8")).replaceAll("__V__", String(V)));
  }
  const ic = url.pathname.match(/^\/icon-(192|512)\.png$/);
  if (ic) {
    res.setHeader("content-type", "image/png");
    return res.end(
      new resvg.Resvg(iconSvg(+ic[1]), { fitTo: { mode: "width", value: +ic[1] } })
        .render()
        .asPng(),
    );
  }
  let p = path.join(root, decodeURIComponent(url.pathname));
  if (!p.startsWith(root)) {
    res.statusCode = 403;
    return res.end();
  }
  if (url.pathname.endsWith("/")) p = path.join(p, "index.html");
  try {
    const data = await readFile(p);
    res.setHeader("content-type", types[path.extname(p)] ?? "application/octet-stream");
    res.end(data);
  } catch {
    res.statusCode = 404;
    res.end("not found");
  }
}).listen(port, "0.0.0.0", () => console.log("client origin on", port));
