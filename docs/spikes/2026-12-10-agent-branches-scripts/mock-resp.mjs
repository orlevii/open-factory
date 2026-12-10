import fs from "node:fs";
import http from "node:http";

const log = "/tmp/spike-branches-2/mock-resp.log";
http
  .createServer((req, res) => {
    let b = "";
    req.on("data", (c) => (b += c));
    req.on("end", async () => {
      fs.appendFileSync(log, `${req.method} ${req.url}\n`);
      if (req.method !== "POST" || !req.url.includes("/responses")) {
        res.writeHead(404);
        return res.end("{}");
      }
      const words = ["PINEAPPLE", "BANANA", "CHERRY"].filter((w) => b.includes(w));
      const last = (() => {
        try {
          const j = JSON.parse(b);
          const i = j.input ?? [];
          const u = [...i].reverse().find((x) => x.role === "user");
          return JSON.stringify(u?.content ?? "").slice(0, 200);
        } catch {
          return "?";
        }
      })();
      fs.appendFileSync(log, `  REQ words=${words.join(",")} last_user=${last}\n`);
      if (last.includes("GATE")) {
        while (!fs.existsSync("/tmp/spike-branches-2/cgate"))
          await new Promise((r) => setTimeout(r, 300));
      }
      const text = "SEES:" + words.join(",");
      const id = "resp_" + Math.random().toString(36).slice(2);
      res.writeHead(200, { "content-type": "text/event-stream" });
      const ev = (t, d) => res.write(`event: ${t}\ndata: ${JSON.stringify({ type: t, ...d })}\n\n`);
      ev("response.created", { response: { id } });
      ev("response.output_item.done", {
        item: {
          type: "message",
          role: "assistant",
          id: "msg_" + id,
          content: [{ type: "output_text", text }],
        },
      });
      ev("response.completed", {
        response: {
          id,
          usage: {
            input_tokens: 10,
            input_tokens_details: null,
            output_tokens: 5,
            output_tokens_details: null,
            total_tokens: 15,
          },
        },
      });
      res.end();
    });
  })
  .listen(3191, "172.25.0.1");
