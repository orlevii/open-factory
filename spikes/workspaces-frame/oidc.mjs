// Fake "Google-style" OIDC provider: the login page refuses framing (XFO DENY + frame-ancestors 'none').
// usage: node oidc.mjs <backendPort>
import http from "node:http";
const codes = new Map();
http
  .createServer((req, res) => {
    const u = new URL(req.url, "http://x");
    if (u.pathname === "/authorize") {
      res.writeHead(200, {
        "content-type": "text/html",
        "x-frame-options": "DENY",
        "content-security-policy": "frame-ancestors 'none'",
      });
      const back = `${u.searchParams.get("redirect_uri")}?state=${u.searchParams.get("state")}`;
      return res.end(
        `<!doctype html><title>FakeGoogle</title><h1>FakeGoogle sign in</h1><a id="approve" href="/approve?back=${encodeURIComponent(back)}&email=${encodeURIComponent(u.searchParams.get("email") ?? "oauth@example.com")}">Continue as oauth@example.com</a>`,
      );
    }
    if (u.pathname === "/approve") {
      const code = Math.random().toString(36).slice(2);
      codes.set(code, u.searchParams.get("email"));
      res.writeHead(302, { location: `${u.searchParams.get("back")}&code=${code}` });
      return res.end();
    }
    if (u.pathname === "/token" && req.method === "POST") {
      let b = "";
      req.on("data", (d) => (b += d));
      req.on("end", () => {
        const email = codes.get(JSON.parse(b).code);
        if (!email) { res.writeHead(400); return res.end("{}"); }
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify({ access_token: `at-${email}` }));
      });
      return;
    }
    if (u.pathname === "/userinfo") {
      res.writeHead(200, { "content-type": "application/json" });
      return res.end(JSON.stringify({ email: String(req.headers.authorization).replace("Bearer at-", "") }));
    }
    res.writeHead(404); res.end();
  })
  .listen(Number(process.argv[2]), "127.0.0.1");
