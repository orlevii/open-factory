// usage: node tls-pipe.mjs <listenPort> <backendPort> <certDir>  (TCP-level TLS terminator: HTTP and WebSocket pass through untouched)
import fs from "node:fs";
import net from "node:net";
import tls from "node:tls";
const [lp, bp, dir] = process.argv.slice(2);
tls
  .createServer({ key: fs.readFileSync(`${dir}/k.pem`), cert: fs.readFileSync(`${dir}/c.pem`) }, (s) => {
    const b = net.connect(Number(bp), "127.0.0.1");
    s.pipe(b).pipe(s);
    s.on("error", () => b.destroy());
    b.on("error", () => s.destroy());
  })
  .listen(Number(lp), "::");
