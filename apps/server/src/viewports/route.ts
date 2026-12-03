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
import type { DockerClient } from "../runtime/docker/client.ts";
import { containerName, LABEL_AGENT_ID } from "../runtime/docker/containers.ts";
import { checkUpgrade } from "../ws/upgrade-auth.ts";
import { type ViewerHandle, ViewportSessions } from "./sessions.ts";
import { ackUpstream, agentBrowserSource, configUpstream } from "./sources/agent-browser.ts";
import type { ViewportSource } from "./sources/types.ts";
import type { ViewportStore } from "./store.ts";
import {
  connectUpstream,
  openViewportStream,
  ViewportHibernatedError,
  type ViewportTarget,
  ViewportUnreachableError,
} from "./stream.ts";

/** Viewport spec §4.1: the upstream must send `status` within this, or the viewer is told and closed. */
export const STATUS_TIMEOUT_MS = 5000;
const DEFAULT_MAX_FPS = 10;
/**
 * How long a Docker upstream gets to finish its WebSocket close handshake before it is cut. The bridge exits only when
 * its socket to the stream server closes, and a server may keep a socket half-open after the client's FIN (a plain
 * http-upgrade server does): a close frame makes it close its end, a cut alone would leave the bridge running.
 */
export const UPSTREAM_CLOSE_GRACE_MS = 1000;

/**
 * Ends an upstream. Local: cut at once (the socket is ours). Docker: a close frame (1000) first, then the cut after
 * `UPSTREAM_CLOSE_GRACE_MS` if the server hasn't closed by then. One still connecting is closed once open.
 */
function retireUpstream(ws: WebSocket, stream: Duplex, docker: boolean) {
  const cut = () => {
    ws.terminate();
    stream.destroy();
  };
  if (!docker) return cut();
  const timer = setTimeout(cut, UPSTREAM_CLOSE_GRACE_MS);
  ws.once("close", () => clearTimeout(timer));
  if (ws.readyState === ws.OPEN) ws.close(1000);
  else if (ws.readyState === ws.CONNECTING) ws.once("open", () => ws.close(1000));
}

/**
 * How long the relay keeps looking for a Docker agent's container to have stopped once its upstream ended, and how
 * often: the exec's stream ends as the container's processes die, a moment before the daemon reports it stopped.
 */
const CONTAINER_LOOK_MS = 2000;
const CONTAINER_LOOK_EVERY_MS = 250;

/**
 * What the Docker agent's container is seen as within `CONTAINER_LOOK_MS`: `stopped` (none, or not running),
 * `foreign` (a container under its name with another agent-id label, or none: an open would say unreachable), or
 * `running` when it still runs then or the daemon can't tell.
 */
async function containerAfterEnd(
  t: Extract<ViewportTarget, { runtime: "docker" }>,
): Promise<"stopped" | "foreign" | "running"> {
  const deadline = Date.now() + CONTAINER_LOOK_MS;
  for (;;) {
    const left = deadline - Date.now();
    let timer: NodeJS.Timeout | undefined;
    const unknown = new Promise<undefined>((resolve) => {
      timer = setTimeout(() => resolve(undefined), Math.max(left, 0));
    });
    try {
      const seen = await Promise.race([
        t.docker
          .findContainer(t.container)
          .then((info) =>
            info && info.labels[LABEL_AGENT_ID] !== t.agentId
              ? ("foreign" as const)
              : info?.running
                ? ("running" as const)
                : ("stopped" as const),
          ),
        unknown,
      ]);
      if (seen === undefined) return "running";
      if (seen !== "running") return seen;
    } catch {
      return "running";
    } finally {
      clearTimeout(timer);
    }
    if (Date.now() + CONTAINER_LOOK_EVERY_MS > deadline) return "running";
    await new Promise((r) => setTimeout(r, CONTAINER_LOOK_EVERY_MS));
  }
}

/**
 * A Docker stream opened for a viewer that has gone (no ws on it yet): its stdin ends, so the bridge's socket ends
 * before any upgrade and the server closes it; cut after the grace either way. Local: destroyed at once.
 */
function dropStream(stream: Duplex, docker: boolean) {
  if (!docker) return void stream.destroy();
  stream.end();
  const timer = setTimeout(() => stream.destroy(), UPSTREAM_CLOSE_GRACE_MS);
  stream.once("close", () => clearTimeout(timer));
}

export type ViewportRouteOptions = {
  viewports: Pick<ViewportStore, "get" | "portHolder">;
  /** Reaches a Docker agent's browser through an exec (spec §4.4); never starts a container. */
  docker: Pick<DockerClient, "findContainer" | "execStream">;
  /** Tests shorten it; `STATUS_TIMEOUT_MS` otherwise. */
  statusTimeoutMs?: number;
};

const paramsSchema = z.object({ ref: z.string() });
const querySchema = z.object({
  maxFps: z.coerce.number().int().min(1).max(VIEWPORT_MAX_FPS).optional(),
});

type Target = { id: string; ref: string; port: number };
type Page = { url: string; title: string };
/** One viewer socket, as its agent's shared listeners see it. */
type Member = { follow(): void; end(): void };
/**
 * Per agent with at least one viewer socket. `page` is what its browser last reported on a live upstream, kept only
 * while one is live (`upstreams`); `epoch` is bumped when the browser changes, so a page an old upstream reports
 * afterwards is never kept.
 */
type AgentViewers = {
  ref: string;
  members: Set<Member>;
  upstreams: number;
  page?: Page;
  epoch: number;
  off: () => void;
};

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
  /** A new viewer gets its agent's last page once its access is re-checked, so the page line (the origin check) shows
   *  with the first frame, not at the next tab change. */
  const viewers = new Map<string, AgentViewers>();
  /** A new or ended browser: its old page is never shown again. */
  const forgetPage = (v: AgentViewers) => {
    v.page = undefined;
    v.epoch++;
  };

  function join(agentId: string, ref: string, member: Member) {
    let v = viewers.get(agentId);
    if (!v) {
      const created: AgentViewers = {
        ref,
        members: new Set(),
        upstreams: 0,
        epoch: 0,
        off: () => {},
      };
      // `register_viewport` records `viewport_registered` once the store has the new port: viewers follow it, reading
      // the port from the store (the event carries the kind only: the port never reaches a client).
      created.off = app.bus.subscribe(agentId, (m) => {
        if (m.type !== "session_event" || m.event.event.type !== "viewport_registered") return;
        forgetPage(created);
        for (const s of [...created.members]) s.follow();
      });
      viewers.set(agentId, created);
      v = created;
    }
    v.members.add(member);
    const joined = v;
    return () => {
      joined.members.delete(member);
      if (joined.members.size || viewers.get(agentId) !== joined) return;
      joined.off();
      viewers.delete(agentId);
    };
  }
  // Archive and terminate clear the viewport (the status loses it): the sockets close, taken over or not.
  app.bus.subscribeAll((m) => {
    if (m.type !== "agent_status" || m.viewport) return;
    for (const v of viewers.values()) {
      if (v.ref !== m.agent) continue;
      forgetPage(v);
      for (const s of [...v.members]) s.end();
    }
  });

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

  const targetOf = async (
    ref: string,
    agentId: string,
    log: FastifyRequest["log"],
  ): Promise<ViewportTarget> =>
    (await app.configStore.runtimeOf(ref)) === "local"
      ? { runtime: "local" }
      : {
          runtime: "docker",
          docker: opts.docker,
          container: containerName(ref),
          agentId,
          // The agent only: whatever the bridge wrote could hold page or input text.
          onStderr: () => log.warn({ agent: ref }, "viewport bridge wrote to stderr"),
        };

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
        | { ws: WebSocket; stream: Duplex; timer: ReturnType<typeof setTimeout>; docker: boolean }
        | undefined;
      let shared: AgentViewers | undefined;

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
        upstreamGone();
        clearTimeout(u.timer);
        retireUpstream(u.ws, u.stream, u.docker);
      };

      /** The page lives only while some upstream of this agent does: with none, nobody sees the browser change. */
      function upstreamGone() {
        if (!shared) return;
        shared.upstreams--;
        if (shared.upstreams === 0) shared.page = undefined;
      }

      async function connect(port: number) {
        const gen = ++generation;
        closeUpstream();
        const epoch = shared?.epoch;
        let stream: Duplex;
        let target: ViewportTarget | undefined;
        let docker = false;
        try {
          const t = await targetOf(agent, agentId, log);
          target = t;
          docker = t.runtime === "docker";
          // D11, defence in depth: a local agent's port that another live local agent holds is that agent's browser
          // (a port registered under another runtime, say). Both are refused until one re-registers: fail closed.
          if (!docker && (await opts.viewports.portHolder(port, agentId)))
            throw new ViewportUnreachableError();
          stream = await openViewportStream(t, port);
        } catch (err) {
          if (gen !== generation) return;
          // A Docker agent with no running container: its browser stopped with it, and watching starts nothing.
          if (err instanceof ViewportHibernatedError) {
            log.info({ agent, code: err.code }, "viewport agent hibernated");
            return send({ type: "source", connected: false, reason: "hibernated" });
          }
          const code = err instanceof ViewportUnreachableError ? err.code : "viewport_open_failed";
          log.warn({ agent, code }, "viewport upstream unreachable");
          return send({ type: "source", connected: false, reason: "unreachable" });
        }
        // Errors surface through the ws client below (`error`, then `close`); this keeps an early one from throwing.
        stream.on("error", () => {});
        if (gen !== generation) return dropStream(stream, docker);
        const ws = connectUpstream(stream, port, source.path({ maxFps }));
        /** Whether this upstream ever said its browser is connected: its end is then `stopped`, not `unreachable`. */
        let wasLive = false;
        // Like an upstream close or an unreachable port: only the upstream closes, the viewer stays open for its Retry.
        const timer = setTimeout(() => {
          if (upstream?.ws !== ws) return;
          log.warn({ agent, code: "viewport_no_status" }, "viewport upstream sent no status");
          closeUpstream();
          send({ type: "source", connected: false, reason: "unreachable" });
        }, statusTimeoutMs);
        upstream = { ws, stream, timer, docker };
        if (shared) shared.upstreams++;
        ws.on("message", (data) => {
          if (upstream?.ws !== ws) return;
          let raw: unknown;
          try {
            raw = JSON.parse(String(data));
          } catch {
            return;
          }
          for (const m of source.fromUpstream(raw)) {
            if (m.type === "source") {
              clearTimeout(timer);
              if (m.connected) wasLive = true;
            }
            if (m.type === "page" && shared && shared.epoch === epoch)
              shared.page = { url: m.url, title: m.title };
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
          upstreamGone();
          const reason = wasLive ? "stopped" : "unreachable";
          if (target?.runtime !== "docker")
            return send({ type: "source", connected: false, reason });
          // A Docker container stopping mid-stream ends here too (its exec's end closes the upstream): a container seen
          // not running is hibernated, and one under the agent's name that isn't the agent's unreachable, as a new
          // open would say.
          void containerAfterEnd(target).then((seen) => {
            if (gen !== generation || closed) return;
            send({
              type: "source",
              connected: false,
              reason:
                seen === "stopped" ? "hibernated" : seen === "foreign" ? "unreachable" : reason,
            });
          });
        });
      }
      const reconnect = async () => {
        const v = await opts.viewports.get(agentId);
        if (closed) return;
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

      const leave = join(agentId, agent, {
        follow: () =>
          void reconnect().catch(() =>
            log.error({ agent, code: "viewport_reconnect_failed" }, "viewport reconnect failed"),
          ),
        end: () => closeWith(1000, "agent ended"),
      });
      shared = viewers.get(agentId);
      // S10 §9.4: disabling the user closes this socket, as on /api/ws.
      const offUser = app.bus.onUserClose(user.id, () => closeWith(1008, "user disabled"));
      const detach = sessions.attach(agentId, handle);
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
          else if (shared?.page && !closed) send({ type: "page", ...shared.page });
        })
        .catch(() =>
          log.error({ agent, code: "viewport_recheck_failed" }, "viewport re-check failed"),
        );

      socket.on("pong", () => sessions.pong(agentId, socketId));
      socket.on("close", () => {
        closed = true;
        generation++;
        closeUpstream();
        leave();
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
