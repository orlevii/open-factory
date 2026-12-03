import { randomUUID } from "node:crypto";
import type { Duplex } from "node:stream";
import {
  normaliseRef,
  VIEWPORT_MAX_FPS,
  type ViewportServerMessage,
  viewportClientMessageSchema,
  viewportServerMessageSchema,
} from "@open-factory/shared";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import type { WebSocket } from "ws";
import { z } from "zod";
import { containerName } from "../runtime/docker/containers.ts";
import { checkUpgrade } from "../ws/upgrade-auth.ts";
import { type ViewerHandle, ViewportSessions } from "./sessions.ts";
import { ackUpstream, agentBrowserSource, configUpstream } from "./sources/agent-browser.ts";
import type { ViewportSource } from "./sources/types.ts";
import type { ViewportStore } from "./store.ts";
import {
  connectUpstream,
  openViewportStream,
  type ViewportTarget,
  ViewportUnreachableError,
} from "./stream.ts";

/** Viewport spec §4.1: the upstream must send `status` within this, or the viewer is told and closed. */
export const STATUS_TIMEOUT_MS = 5000;
const DEFAULT_MAX_FPS = 10;

export type ViewportRouteOptions = {
  viewports: Pick<ViewportStore, "get">;
  /** Tests shorten it; `STATUS_TIMEOUT_MS` otherwise. */
  statusTimeoutMs?: number;
};

const paramsSchema = z.object({ ref: z.string() });
const querySchema = z.object({
  maxFps: z.coerce.number().int().min(1).max(VIEWPORT_MAX_FPS).optional(),
});

type Target = { id: string; ref: string; port: number };

const notFound = (reply: FastifyReply) =>
  reply.code(404).send({ error: { code: "not_found", message: "No viewport here" } });

/**
 * `GET /api/agents/:ref/viewport` (viewport spec §4): a signed-in human's WebSocket to an agent's registered browser.
 * One upstream per viewer socket; only frames, page info and source status go down (through the source adapter, so
 * console output, commands and the port never reach the viewer), and only ack/config and the driver's validated input
 * go up. Message bodies are never logged: errors log `{agent, code}`.
 */
export async function viewportRoutes(app: FastifyInstance, opts: ViewportRouteOptions) {
  const source: ViewportSource = agentBrowserSource;
  const statusTimeoutMs = opts.statusTimeoutMs ?? STATUS_TIMEOUT_MS;
  const sessions = new ViewportSessions({
    // `load`, not `get`: a viewer of a hibernated agent still needs its runtime for a takeover.
    runtimeOf: (agentId) => app.runtimes.load(agentId),
    log: app.log,
  });
  const targets = new WeakMap<FastifyRequest, Target>();
  /** Per agent: the page its browser last reported on any viewer's upstream. A new viewer gets it the moment its
   *  socket opens, so the page line (the origin check) shows with the first frame, not at the next tab change. */
  const lastPages = new Map<string, { url: string; title: string }>();

  /** Unknown, not an agent, terminated, archived or no viewport: the same 404, so existence doesn't leak (D9). */
  async function findViewport(request: FastifyRequest, reply: FastifyReply) {
    const ref = normaliseRef((request.params as z.infer<typeof paramsSchema>).ref);
    const row = ref ? await app.store.agentByRef(ref) : undefined;
    if (!row || row.terminatedAt || row.archivedAt) return notFound(reply);
    const viewport = await opts.viewports.get(row.id);
    if (!viewport) return notFound(reply);
    // Archive and terminate stop only a loaded runtime (`runtimes.get`), and it's that runtime's status frame (no
    // `viewport`) that closes the viewers and its stop that clears the viewport: a viewer keeps the runtime loaded.
    await app.runtimes.load(row.id);
    targets.set(request, { id: row.id, ref: row.ref, port: viewport.port });
  }

  const targetOf = async (ref: string): Promise<ViewportTarget> =>
    (await app.configStore.runtimeOf(ref)) === "local"
      ? { runtime: "local" }
      : { runtime: "docker", containerId: containerName(ref) };

  app.get(
    "/api/agents/:ref/viewport",
    {
      websocket: true,
      preValidation: checkUpgrade(app, { untrustedOrigin: 403 }),
      preHandler: findViewport,
      schema: { params: paramsSchema, querystring: querySchema },
    },
    (socket, request) => {
      const user = request.user;
      const target = targets.get(request);
      if (!user || !target) return socket.close(1008, "unauthorized");
      const { id: agentId, ref: agent } = target;
      const log = request.log;
      const socketId = randomUUID();
      let maxFps = (request.query as z.infer<typeof querySchema>).maxFps ?? DEFAULT_MAX_FPS;
      let closed = false;
      /** Bumped by every (re)connect and the close: an open that resumes into a newer one is dropped. */
      let generation = 0;
      let upstream:
        | { ws: WebSocket; stream: Duplex; timer: ReturnType<typeof setTimeout> }
        | undefined;

      // Parsed through the wire schema: a field the schema doesn't name (a port, a command) never goes out.
      const send = (m: ViewportServerMessage) => {
        if (socket.readyState !== socket.OPEN) return;
        const parsed = viewportServerMessageSchema.safeParse(m);
        if (!parsed.success)
          return log.error({ agent, code: "bad_server_message" }, "viewport message dropped");
        socket.send(JSON.stringify(parsed.data));
      };
      const closeWith = (code: number, reason: string) => {
        if (socket.readyState === socket.OPEN) socket.close(code, reason);
      };
      const toUpstream = (m: unknown) => {
        const ws = upstream?.ws;
        if (ws && ws.readyState === ws.OPEN) ws.send(JSON.stringify(m));
      };

      /** Ours to close: the upstream's own close no longer reports `source{connected:false}`. */
      const closeUpstream = () => {
        const u = upstream;
        upstream = undefined;
        if (!u) return;
        clearTimeout(u.timer);
        u.ws.terminate();
        u.stream.destroy();
      };

      async function connect(port: number) {
        const gen = ++generation;
        closeUpstream();
        let stream: Duplex;
        try {
          stream = await openViewportStream(await targetOf(agent), port);
        } catch (err) {
          if (gen !== generation) return;
          const code = err instanceof ViewportUnreachableError ? err.code : "viewport_open_failed";
          log.warn({ agent, code }, "viewport upstream unreachable");
          return send({ type: "source", connected: false });
        }
        // Errors surface through the ws client below (`error`, then `close`); this keeps an early one from throwing.
        stream.on("error", () => {});
        if (gen !== generation) return void stream.destroy();
        const ws = connectUpstream(stream, port, source.path({ maxFps }));
        // Like an upstream close or an unreachable port: only the upstream closes, the viewer stays open for its Retry.
        const timer = setTimeout(() => {
          if (upstream?.ws !== ws) return;
          log.warn({ agent, code: "viewport_no_status" }, "viewport upstream sent no status");
          closeUpstream();
          send({ type: "source", connected: false });
        }, statusTimeoutMs);
        upstream = { ws, stream, timer };
        ws.on("message", (data) => {
          if (upstream?.ws !== ws) return;
          let raw: unknown;
          try {
            raw = JSON.parse(String(data));
          } catch {
            return;
          }
          for (const m of source.fromUpstream(raw)) {
            if (m.type === "source") clearTimeout(timer);
            if (m.type === "page") lastPages.set(agentId, { url: m.url, title: m.title });
            send(m);
          }
        });
        ws.on("error", () =>
          log.warn({ agent, code: "viewport_upstream_error" }, "viewport upstream failed"),
        );
        ws.on("close", () => {
          clearTimeout(timer);
          stream.destroy();
          if (upstream?.ws !== ws) return;
          upstream = undefined;
          send({ type: "source", connected: false });
        });
      }
      const reconnect = async () => {
        const v = await opts.viewports.get(agentId);
        if (closed) return;
        // A new port is a new browser: its page is its own to report, never the old one's.
        lastPages.delete(agentId);
        if (v) await connect(v.port);
        else socket.close(1000, "agent ended");
      };

      const handle: ViewerHandle = {
        socketId,
        user: { id: user.id, ref: user.ref, name: user.name },
        send,
        sendInput: (input) => {
          for (const m of source.toUpstream(input)) toUpstream(m);
        },
        ping: () => {
          if (socket.readyState === socket.OPEN) socket.ping();
        },
        close: () => socket.close(1000, "closed"),
      };

      // `register_viewport` records `viewport_registered` once the store has the new port: viewers follow it, reading
      // the port from the store (the event carries the kind only: the port never reaches a client).
      const offEvents = app.bus.subscribe(agentId, (m) => {
        if (m.type === "session_event" && m.event.event.type === "viewport_registered")
          void reconnect().catch(() =>
            log.error({ agent, code: "viewport_reconnect_failed" }, "viewport reconnect failed"),
          );
      });
      // Archive and terminate clear the viewport (the status loses it): the sockets close, taken over or not.
      const offStatus = app.bus.subscribeAll((m) => {
        if (m.type === "agent_status" && m.agent === agent && !m.viewport) {
          lastPages.delete(agentId);
          closeWith(1000, "agent ended");
        }
      });
      // S10 §9.4: disabling the user closes this socket, as on /api/ws.
      const offUser = app.bus.onUserClose(user.id, () => closeWith(1008, "user disabled"));
      const detach = sessions.attach(agentId, handle);
      const page = lastPages.get(agentId);
      if (page) send({ type: "page", ...page });
      // Once subscribed, one re-check: a disable, archive or terminate that committed between the upgrade's checks and
      // the listeners above was missed by them. Archive and terminate commit before they clear the viewport.
      void Promise.all([
        app.userAdmin.isDisabled(user.id),
        app.store.agentById(agentId),
        opts.viewports.get(agentId),
      ])
        .then(([disabled, row, viewport]) => {
          if (disabled) closeWith(1008, "user disabled");
          else if (!row || row.terminatedAt || row.archivedAt || !viewport)
            closeWith(1000, "agent ended");
        })
        .catch(() =>
          log.error({ agent, code: "viewport_recheck_failed" }, "viewport re-check failed"),
        );

      socket.on("pong", () => sessions.pong(agentId, socketId));
      socket.on("close", () => {
        closed = true;
        generation++;
        closeUpstream();
        offEvents();
        offStatus();
        offUser();
        detach();
      });
      socket.on("message", (data) => {
        let parsed: ReturnType<typeof viewportClientMessageSchema.safeParse>;
        try {
          parsed = viewportClientMessageSchema.safeParse(JSON.parse(String(data)));
        } catch {
          return send({ type: "error", code: "bad_message" });
        }
        if (!parsed.success) return send({ type: "error", code: "bad_message" });
        const m = parsed.data;
        if (m.type === "ack") return toUpstream(ackUpstream(m.seq));
        if (m.type === "config") {
          maxFps = m.maxFps;
          return toUpstream(configUpstream(m.maxFps));
        }
        void sessions.handle(agentId, socketId, m);
      });
      void connect(target.port).catch(() =>
        log.error({ agent, code: "viewport_connect_failed" }, "viewport connect failed"),
      );
    },
  );
}
