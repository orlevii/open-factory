import { Readable } from "node:stream";
import type { ReadableStream as NodeReadableStream } from "node:stream/web";
import Fastify, { type FastifyBaseLogger, type FastifyInstance } from "fastify";
import type { BrowserRelay } from "../browser/relay.ts";
import { BRIDGE_WARNING, inCidr } from "./bind-hosts.ts";
import type { AgentTokens } from "./tokens.ts";

export const AGENT_BODY_LIMIT = 512 * 1024;

export interface AgentListenerInput {
  hosts: string[];
  /** Hosts (a subset of `hosts`) whose bind may fail with EADDRNOTAVAIL: logged once, then skipped. */
  optionalHosts?: string[];
  port: number;
  allowedSources: string[];
  version: string;
  tokens: AgentTokens;
  isEnded(agentId: string): Promise<boolean>;
  mcp: (req: Request, agentId: string) => Promise<Response>;
  log: FastifyBaseLogger;
  /** The `/browser` WebSocket relay (browser spec §6.4); without it the listener answers no upgrade. */
  relay?: BrowserRelay;
}

declare module "fastify" {
  interface FastifyRequest {
    agentId?: string;
  }
}

const unauthorized = { error: { code: "unauthorized", message: "Unauthorized" } };

function bearer(header: string | undefined): string | undefined {
  const m = /^Bearer (\S+)$/i.exec(header ?? "");
  return m?.[1];
}

const HOP_BY_HOP = new Set([
  "connection",
  "keep-alive",
  "transfer-encoding",
  "upgrade",
  "te",
  "trailer",
]);
const isHopByHop = (key: string) => HOP_BY_HOP.has(key) || key.startsWith("proxy-");

function buildInstance(i: AgentListenerInput, allowed: (addr: string | undefined) => boolean) {
  const app: FastifyInstance = Fastify({
    // The token travels in this header; no log line may carry it.
    loggerInstance: i.log.child({}, { redact: ["req.headers.authorization"] } as never),
    bodyLimit: AGENT_BODY_LIMIT,
    // An open SSE stream (Claude's `subscriptions/listen`) never ends on its own: close() destroys every connection.
    forceCloseConnections: true,
  });
  // Keep the body raw so the MCP SDK parses it itself.
  app.addContentTypeParser("application/json", { parseAs: "string" }, (_req, body, done) =>
    done(null, body),
  );
  app.decorateRequest("agentId", undefined);

  // 1. Remote address (the connection is also closed before parsing, see `startAgentListener`).
  app.addHook("onRequest", async (req, reply) => {
    if (!allowed(req.socket.remoteAddress)) {
      req.raw.destroy();
      return reply.hijack();
    }
  });
  // 2. Origin: browsers send one on cross-origin POSTs; Claude's MCP client sends none.
  app.addHook("onRequest", async (req, reply) => {
    if (req.headers.origin !== undefined) {
      return reply
        .code(403)
        .send({ error: { code: "forbidden_origin", message: "Origin not allowed" } });
    }
  });
  // 3. Token, on POST /mcp only.
  app.addHook("onRequest", async (req, reply) => {
    if (req.method !== "POST" || req.routeOptions.url !== "/mcp") return;
    const id = i.tokens.verify(bearer(req.headers.authorization));
    if (!id || (await i.isEnded(id.agentId))) return reply.code(401).send(unauthorized);
    req.agentId = id.agentId;
  });

  app.get("/api/status", async () => ({ version: i.version }));
  const notAllowed = async (
    _req: unknown,
    reply: { code(n: number): { send(b: unknown): unknown } },
  ) =>
    reply.code(405).send({ error: { code: "method_not_allowed", message: "Method not allowed" } });
  app.get("/mcp", notAllowed);
  app.delete("/mcp", notAllowed);
  app.post("/mcp", async (req, reply) => {
    const agentId = req.agentId;
    if (!agentId) return reply.code(401).send(unauthorized);
    const headers = new Headers();
    for (const [k, v] of Object.entries(req.headers)) {
      if (v === undefined || k === "content-length" || k === "host") continue;
      headers.set(k, Array.isArray(v) ? v.join(", ") : v);
    }
    const body = typeof req.body === "string" ? req.body : JSON.stringify(req.body ?? {});
    // The client going away (or close() destroying the socket) aborts the handler's request.
    const ac = new AbortController();
    reply.raw.on("close", () => ac.abort());
    const request = new Request(`http://agent.local${req.url}`, {
      method: "POST",
      headers,
      body,
      signal: ac.signal,
    });
    const res = await i.mcp(request, agentId);
    reply.status(res.status);
    res.headers.forEach((value, key) => {
      // Node frames the response itself: the length and every hop-by-hop header are its own (RFC 9110 §7.6.1).
      if (key !== "content-length" && !isHopByHop(key)) reply.header(key, value);
    });
    // An SSE response may never end (Claude's `subscriptions/listen` waits for its first event, the acknowledgement):
    // stream it. Destroying the Node stream when the response closes cancels the upstream reader.
    if (res.body && res.headers.get("content-type")?.startsWith("text/event-stream")) {
      const stream = Readable.fromWeb(res.body as NodeReadableStream<Uint8Array>);
      reply.raw.on("close", () => stream.destroy());
      return reply.send(stream);
    }
    return reply.send(res.body ? Buffer.from(await res.arrayBuffer()) : null);
  });
  return app;
}

/** The listener's source check (spec §5.1): a remote address inside one of the allowed ranges. */
export function sourceAllowed(allowedSources: string[], addr: string | undefined): boolean {
  return addr !== undefined && allowedSources.some((c) => inCidr(addr, c));
}

/** The agent listener (spec §5.1): one small Fastify instance per bind address, same routes and hooks. */
export async function startAgentListener(
  i: AgentListenerInput,
): Promise<{ port: number; hosts: string[]; close(): Promise<void> }> {
  const allowed = (addr: string | undefined) => sourceAllowed(i.allowedSources, addr);
  const started: FastifyInstance[] = [];
  const bound: string[] = [];
  const closeAll = async () => {
    // Upgraded sockets are no longer the HTTP server's to close: the relay ends them first.
    i.relay?.closeAll();
    await Promise.all(started.map((a) => a.close()));
  };
  let port = i.port;
  try {
    for (const host of i.hosts) {
      const app = buildInstance(i, allowed);
      // Refuse a foreign source before a single byte is parsed.
      app.server.on("connection", (socket) => {
        if (!allowed(socket.remoteAddress)) socket.destroy();
      });
      // Every WebSocket upgrade goes to the relay, which answers 404 off `/browser`; the source check holds here too.
      const relay = i.relay;
      if (relay)
        app.server.on("upgrade", (req, socket, head) => {
          if (!allowed(req.socket.remoteAddress)) socket.destroy();
          else relay.handleUpgrade(req, socket, head);
        });
      try {
        await app.listen({ host, port });
      } catch (err) {
        await app.close().catch(() => undefined);
        // Not a local address (rootless Docker, a remote DOCKER_HOST, Docker Desktop for Linux): spec §5.3's fallback.
        if (
          i.optionalHosts?.includes(host) &&
          (err as { code?: unknown }).code === "EADDRNOTAVAIL"
        ) {
          i.log.warn({ host }, BRIDGE_WARNING);
          continue;
        }
        throw new Error(
          `agent listener could not bind ${host}:${port}: ${err instanceof Error ? err.message : String(err)}`,
        );
      }
      started.push(app);
      bound.push(host);
      const addr = app.server.address();
      if (port === 0 && addr && typeof addr === "object") port = addr.port;
    }
    if (started.length === 0) throw new Error("agent listener bound no address");
  } catch (err) {
    await closeAll();
    throw err;
  }
  return { port, hosts: bound, close: closeAll };
}
