import type { IncomingHttpHeaders } from "node:http";
import type { AddressInfo } from "node:net";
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
