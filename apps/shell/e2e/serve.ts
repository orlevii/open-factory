// The https fronts the browser e2e (frame.e2e.ts) runs against, so the shell is the production build under its real
// headers and every workspace is an https server on a public-looking name, as the production shell requires:
//
// - `startStatic`: the shell's `vite build` output, sending the built `dist/_headers` (Cloudflare Pages rules: every
//   matching block applies in order, `! Name` drops a header set earlier) and index.html for any other path (the SPA
//   fallback a Pages project without a 404.html has).
// - `startProxy`: a TLS-terminating reverse proxy in front of one Brownie server's http port (WebSockets included).
// - `ensureCert`: one self-signed certificate for every name of the run, made with `openssl` in a scratch folder at
//   run time (never committed). Its SPKI hash lets Chromium trust exactly this key.
//
// Only erasable TypeScript, like frame.e2e.ts. Every server binds 127.0.0.1; the browser maps the names there.
import { execFileSync } from "node:child_process";
import { createHash, X509Certificate } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, statSync } from "node:fs";
import http from "node:http";
import https from "node:https";
import net from "node:net";
import path from "node:path";

export type Tls = { cert: string; key: string; spki: string };

/** The certificate and key in `dir` (made there if missing) for `names`, and its key's SPKI SHA-256 in base64. */
export function ensureCert(dir: string, names: readonly string[]): Tls {
  mkdirSync(dir, { recursive: true });
  const certFile = path.join(dir, "e2e-cert.pem");
  const keyFile = path.join(dir, "e2e-key.pem");
  const covers = () => {
    if (!existsSync(certFile)) return false;
    const x = new X509Certificate(readFileSync(certFile));
    const sans = x.subjectAltName ?? "";
    return (
      new Date(x.validTo) > new Date(Date.now() + 3_600_000) &&
      names.every((n) => sans.includes(`DNS:${n}`))
    );
  };
  if (!covers()) {
    execFileSync(
      "openssl",
      [
        "req",
        "-x509",
        "-newkey",
        "ec",
        "-pkeyopt",
        "ec_paramgen_curve:prime256v1",
        "-nodes",
        "-days",
        "2",
        "-subj",
        "/CN=Brownie e2e",
        "-keyout",
        keyFile,
        "-out",
        certFile,
        "-addext",
        `subjectAltName=${names.map((n) => `DNS:${n}`).join(",")}`,
        "-addext",
        "basicConstraints=critical,CA:FALSE",
        "-addext",
        "keyUsage=critical,digitalSignature",
        "-addext",
        "extendedKeyUsage=serverAuth",
      ],
      { stdio: "ignore" },
    );
  }
  const cert = readFileSync(certFile, "utf8");
  const spkiDer = new X509Certificate(cert).publicKey.export({ type: "spki", format: "der" });
  return {
    cert,
    key: readFileSync(keyFile, "utf8"),
    spki: createHash("sha256").update(spkiDer).digest("base64"),
  };
}

type Rule = { pattern: RegExp; lines: { drop?: string; name?: string; value?: string }[] };

/** dist/_headers as rules: a path line (`*` is a splat), then its indented `Name: value` and `! Name` lines. */
export function parseHeadersFile(text: string): Rule[] {
  const rules: Rule[] = [];
  for (const raw of text.split("\n")) {
    if (raw.trim() === "" || raw.trim().startsWith("#")) continue;
    if (!/^\s/.test(raw)) {
      const escaped = raw
        .trim()
        .replace(/[.+?^${}()|[\]\\]/g, "\\$&")
        .replace(/\*/g, ".*");
      rules.push({ pattern: new RegExp(`^${escaped}$`), lines: [] });
      continue;
    }
    const rule = rules.at(-1);
    const line = raw.trim();
    if (!rule) continue;
    if (line.startsWith("!")) rule.lines.push({ drop: line.slice(1).trim().toLowerCase() });
    else {
      const at = line.indexOf(":");
      rule.lines.push({ name: line.slice(0, at).trim(), value: line.slice(at + 1).trim() });
    }
  }
  return rules;
}

/** The headers `rules` give a request path: matching rules in order; a name set twice is joined with ", ". */
export function headersFor(
  rules: readonly Rule[],
  pathname: string,
): Map<string, [string, string]> {
  const out = new Map<string, [string, string]>();
  for (const rule of rules) {
    if (!rule.pattern.test(pathname)) continue;
    for (const l of rule.lines) {
      if (l.drop !== undefined) out.delete(l.drop);
      else if (l.name !== undefined && l.value !== undefined) {
        const key = l.name.toLowerCase();
        const had = out.get(key);
        out.set(key, [l.name, had ? `${had[1]}, ${l.value}` : l.value]);
      }
    }
  }
  return out;
}

const TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json",
  ".webmanifest": "application/manifest+json",
  ".png": "image/png",
  ".svg": "image/svg+xml",
  ".ico": "image/x-icon",
  ".woff2": "font/woff2",
  ".woff": "font/woff",
  ".txt": "text/plain; charset=utf-8",
};

/** Serves `dist` over https on 127.0.0.1:`port` with its own `_headers`. */
export function startStatic(o: { dist: string; port: number; tls: Tls }): Promise<https.Server> {
  const root = path.resolve(o.dist);
  const rules = parseHeadersFile(readFileSync(path.join(root, "_headers"), "utf8"));
  const server = https.createServer({ cert: o.tls.cert, key: o.tls.key }, (req, res) => {
    const pathname = decodeURIComponent(new URL(req.url ?? "/", "https://x").pathname);
    let file = path.join(root, pathname);
    if (!file.startsWith(`${root}${path.sep}`) && file !== root) {
      res.writeHead(400).end();
      return;
    }
    if (pathname.endsWith("/")) file = path.join(file, "index.html");
    // The `_headers` file itself is config, never served (as on Pages).
    const found = existsSync(file) && statSync(file).isFile() && path.basename(file) !== "_headers";
    if (!found) file = path.join(root, "index.html");
    const headers: Record<string, string> = {
      "content-type": TYPES[path.extname(file)] ?? "application/octet-stream",
    };
    for (const [name, value] of headersFor(rules, pathname).values()) headers[name] = value;
    const body = readFileSync(file);
    res.writeHead(200, headers);
    res.end(req.method === "HEAD" ? undefined : body);
  });
  return listen(server, o.port);
}

/** An https front on 127.0.0.1:`port` for the http server at `upstream` (an origin), WebSockets passed through. */
export function startProxy(o: { port: number; upstream: string; tls: Tls }): Promise<https.Server> {
  const up = new URL(o.upstream);
  const server = https.createServer({ cert: o.tls.cert, key: o.tls.key }, (req, res) => {
    const forward = http.request(
      { host: up.hostname, port: up.port, method: req.method, path: req.url, headers: req.headers },
      (answer) => {
        res.writeHead(answer.statusCode ?? 502, answer.rawHeaders);
        answer.pipe(res);
      },
    );
    forward.on("error", () => {
      if (!res.headersSent) res.writeHead(502);
      res.end();
    });
    req.pipe(forward);
  });
  server.on("upgrade", (req, socket, head) => {
    const back = net.connect(Number(up.port), up.hostname, () => {
      const lines = [`${req.method} ${req.url} HTTP/${req.httpVersion}`];
      for (let i = 0; i < req.rawHeaders.length; i += 2)
        lines.push(`${req.rawHeaders[i]}: ${req.rawHeaders[i + 1]}`);
      back.write(`${lines.join("\r\n")}\r\n\r\n`);
      if (head.length > 0) back.write(head);
      back.pipe(socket);
      socket.pipe(back);
    });
    const close = () => {
      back.destroy();
      socket.destroy();
    };
    back.on("error", close);
    socket.on("error", close);
  });
  return listen(server, o.port);
}

/** Stops a front at once: open keep-alive connections and sockets too, as a stopped server would. */
export function stop(server: https.Server): Promise<void> {
  return new Promise((resolve) => {
    server.close(() => resolve());
    server.closeAllConnections();
  });
}

function listen(server: https.Server, port: number): Promise<https.Server> {
  // Upgraded sockets leave the server's connection list; track them so `stop` ends them too.
  const sockets = new Set<net.Socket>();
  server.on("connection", (s) => {
    sockets.add(s);
    s.on("close", () => sockets.delete(s));
  });
  const close = server.closeAllConnections.bind(server);
  server.closeAllConnections = () => {
    close();
    for (const s of sockets) s.destroy();
  };
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, "127.0.0.1", () => resolve(server));
  });
}
