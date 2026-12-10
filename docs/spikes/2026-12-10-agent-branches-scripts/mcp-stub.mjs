import fs from "node:fs";
import http from "node:http";

const log = process.argv[3];
http
  .createServer((req, res) => {
    let b = "";
    req.on("data", (c) => (b += c));
    req.on("end", () => {
      const auth = req.headers.authorization ?? "-";
      let m;
      try {
        m = JSON.parse(b);
      } catch {
        m = {};
      }
      fs.appendFileSync(log, `${req.method} ${m.method ?? "-"} auth=${auth}\n`);
      const reply = (r) => {
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify({ jsonrpc: "2.0", id: m.id, result: r }));
      };
      if (req.method !== "POST") {
        res.writeHead(405);
        return res.end();
      }
      if (m.method === "initialize")
        return reply({
          protocolVersion: m.params?.protocolVersion ?? "2025-06-18",
          capabilities: { tools: {} },
          serverInfo: { name: "stub", version: "1" },
        });
      if (m.id === undefined) {
        res.writeHead(202);
        return res.end();
      }
      if (m.method === "tools/list")
        return reply({
          tools: [
            {
              name: "whoami",
              description: "Returns the caller identity",
              inputSchema: { type: "object", properties: {} },
            },
          ],
        });
      if (m.method === "tools/call")
        return reply({ content: [{ type: "text", text: "identity=" + auth }] });
      reply({});
    });
  })
  .listen(Number(process.argv[2]), process.argv[4] ?? "127.0.0.1");
