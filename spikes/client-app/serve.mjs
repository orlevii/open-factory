// Spike: static "client origin" plus a tiny push sender. Usage: node serve.mjs <port> <keysFile>
// Serves ./public. /w/<id>/... falls back to public/w/index.html is NOT used; each scope has its own dir.

import { existsSync } from "node:fs";
import { readFile, writeFile } from "node:fs/promises";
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
const subs = { a: null, b: null };
const types = {
  ".html": "text/html",
  ".js": "text/javascript",
  ".json": "application/json",
  ".webmanifest": "application/manifest+json",
  ".svg": "image/svg+xml",
  ".png": "image/png",
};
const body = (req) =>
  new Promise((r) => {
    let s = "";
    req.on("data", (c) => (s += c));
    req.on("end", () => r(s));
  });

createServer(async (req, res) => {
  const url = new URL(req.url, "http://x");
  const m = url.pathname.match(/^\/(key|sub|send)\/(a|b)$/);
  if (m) {
    const [, op, id] = m;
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
  let p = path.join(root, decodeURIComponent(url.pathname));
  if (!p.startsWith(root)) {
    res.statusCode = 403;
    return res.end();
  }
  if (url.pathname.endsWith("/")) p = path.join(p, "index.html");
  try {
    const data = await readFile(p);
    res.setHeader("content-type", types[path.extname(p)] ?? "application/octet-stream");
    res.setHeader("cache-control", "no-cache");
    res.end(data);
  } catch {
    res.statusCode = 404;
    res.end("not found");
  }
}).listen(port, "0.0.0.0", () => console.log("client origin on", port));
