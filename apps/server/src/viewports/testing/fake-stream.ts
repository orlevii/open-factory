import { createHash } from "node:crypto";
import http, { type IncomingHttpHeaders } from "node:http";
import type { AddressInfo } from "node:net";
import type { Duplex } from "node:stream";
import { WebSocketServer } from "ws";

export const FAKE_STATUS = {
  type: "status",
  connected: true,
  engine: "firefox",
  recording: false,
  screencasting: false,
  viewportWidth: 1366,
  viewportHeight: 682,
} as const;

export type FakeStream = {
  port: number;
  /** Every message received from a client, parsed as JSON when possible. */
  received: unknown[];
  /** Headers of every upgrade request, in connection order. */
  upgradeHeaders: IncomingHttpHeaders[];
  /** Request paths (with query) of every upgrade request. */
  urls: string[];
  send(msg: unknown): void;
  clients(): number;
  close(): Promise<void>;
};

/**
 * Test double for agent-browser's stream server: a ws server on 127.0.0.1 (ephemeral port). It greets each client with
 * `status` unless `status: false` (an upstream that never answers).
 */
export const startFakeStream = async (opts: { status?: boolean } = {}): Promise<FakeStream> => {
  const wss = new WebSocketServer({ host: "127.0.0.1", port: 0 });
  await new Promise<void>((resolve, reject) => {
    wss.once("listening", resolve);
    wss.once("error", reject);
  });
  const received: unknown[] = [];
  const upgradeHeaders: IncomingHttpHeaders[] = [];
  const urls: string[] = [];
  wss.on("connection", (ws, req) => {
    upgradeHeaders.push(req.headers);
    urls.push(req.url ?? "");
    ws.on("message", (data) => {
      const text = data.toString();
      try {
        received.push(JSON.parse(text));
      } catch {
        received.push(text);
      }
    });
    if (opts.status !== false) ws.send(JSON.stringify(FAKE_STATUS));
  });
  return {
    port: (wss.address() as AddressInfo).port,
    received,
    upgradeHeaders,
    urls,
    send: (msg) => {
      const text = typeof msg === "string" ? msg : JSON.stringify(msg);
      for (const c of wss.clients) c.send(text);
    },
    clients: () => wss.clients.size,
    close: () =>
      new Promise<void>((resolve) => {
        for (const c of wss.clients) c.terminate();
        wss.close(() => resolve());
      }),
  };
};

export type HalfOpenStream = {
  port: number;
  /** Upgraded sockets not yet closed. */
  clients(): number;
  close(): Promise<void>;
};

/**
 * A stream server that, like a plain Node http-upgrade server with no `end` handler (allowHalfOpen), keeps a socket
 * open after the client's FIN: only a WebSocket close frame makes it close its end. A bridge whose stdin ends without a
 * close frame stays alive against it, so it shows a leaked bridge. Greets with `status` unless `status: false`.
 */
export const startHalfOpenStream = async (
  opts: { status?: boolean } = {},
): Promise<HalfOpenStream> => {
  const server = http.createServer();
  const sockets = new Set<Duplex>();
  server.on("upgrade", (req, socket: Duplex) => {
    const accept = createHash("sha1")
      .update(`${req.headers["sec-websocket-key"]}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`)
      .digest("base64");
    socket.on("error", () => {});
    sockets.add(socket);
    socket.once("close", () => sockets.delete(socket));
    socket.write(
      `HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`,
    );
    if (opts.status !== false) {
      const p = Buffer.from(JSON.stringify(FAKE_STATUS));
      // Over 125 bytes: a 16-bit length.
      const head = Buffer.from([0x81, 126, 0, 0]);
      head.writeUInt16BE(p.length, 2);
      socket.write(Buffer.concat([head, p]));
    }
    // Frames are read only far enough to see a close (opcode 8): it is answered, and only then is our end closed.
    let buf = Buffer.alloc(0);
    socket.on("data", (d: Buffer) => {
      buf = Buffer.concat([buf, d]);
      while (buf.length >= 2) {
        const b1 = buf[1] ?? 0;
        let len = b1 & 0x7f;
        let at = 2;
        if (len === 126) {
          if (buf.length < 4) return;
          len = buf.readUInt16BE(2);
          at = 4;
        } else if (len === 127) {
          if (buf.length < 10) return;
          len = Number(buf.readBigUInt64BE(2));
          at = 10;
        }
        const end = at + (b1 & 0x80 ? 4 : 0) + len;
        if (buf.length < end) return;
        const opcode = (buf[0] ?? 0) & 0x0f;
        buf = buf.subarray(end);
        if (opcode === 8) {
          socket.end(Buffer.from([0x88, 0x02, 0x03, 0xe8]));
          return;
        }
      }
    });
  });
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  return {
    port: (server.address() as AddressInfo).port,
    clients: () => sockets.size,
    close: () =>
      new Promise<void>((resolve) => {
        for (const s of sockets) s.destroy();
        server.close(() => resolve());
      }),
  };
};
