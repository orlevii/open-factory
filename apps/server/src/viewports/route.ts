import { randomUUID } from "node:crypto";
import {
  normaliseRef,
  VIEWPORT_MAX_FPS,
  type ViewportServerMessage,
  viewportClientMessageSchema,
  viewportServerMessageSchema,
} from "@open-factory/shared";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import { CAPTURE } from "../browser/capture.ts";
import type { BrowserManager } from "../browser/manager.ts";
import { BrowserViews } from "../browser/view.ts";
import { checkUpgrade } from "../ws/upgrade-auth.ts";
import { type SessionClock, type ViewerHandle, ViewportSessions } from "./sessions.ts";

export type ViewportRouteOptions = {
  /** The agents' built-in browsers (browser spec §7): the view reads them; only a Take over starts one. */
  browsers: Pick<
    BrowserManager,
    "state" | "controller" | "onChange" | "attachIfRunning" | "ensureAwake" | "settingOn"
  >;
  /** Tests inject one; real time otherwise. */
  clock?: SessionClock;
};

const paramsSchema = z.object({ ref: z.string() });
const querySchema = z.object({
  maxFps: z.coerce.number().int().min(1).max(VIEWPORT_MAX_FPS).optional(),
});

type Target = { id: string; ref: string };
/** One viewer socket, as its agent's closers see it. */
type Member = { end(reason: string): void };

const notFound = (reply: FastifyReply) =>
  reply.code(404).send({ error: { code: "not_found", message: "No viewport here" } });

/**
 * `GET /api/agents/:ref/viewport` (browser spec §7): a signed-in human's WebSocket to an agent's built-in browser.
 * The view (`BrowserViews`) sends the browser's state, its tabs and frames; only ack/config and the driver's validated
 * input and commands go up, through `ViewportSessions`. Opening a socket never starts the browser (P11); a Take over
 * does. Message bodies are never logged: errors log `{agent, code}`.
 */
export async function viewportRoutes(app: FastifyInstance, opts: ViewportRouteOptions) {
  const browsers = opts.browsers;
  const views = new BrowserViews({
    manager: browsers,
    log: app.log,
    ...(opts.clock ? { clock: opts.clock } : {}),
  });
  const sessions = new ViewportSessions({
    // `load`, not `get`: a viewer of a hibernated agent still needs its runtime for a takeover.
    runtimeOf: (agentId) => app.runtimes.load(agentId),
    log: app.log,
    browser: {
      state: (agentId) => browsers.state(agentId),
      ensureAwake: (agentId) => browsers.ensureAwake(agentId, "takeover"),
    },
    // A drive's end or a new driver lets go of the mouse buttons the last one held.
    onDriveChange: (agentId) => views.driveChanged(agentId),
    ...(opts.clock ? { clock: opts.clock } : {}),
  });
  const targets = new WeakMap<FastifyRequest, Target>();
  /** Every open viewer socket, by agent ref: an archive, a terminate or the setting going off closes them. */
  const members = new Map<string, Set<Member>>();

  // Archive, terminate and the Browser setting off publish `browser: null` on the agent's status: its sockets close,
  // taken over or not.
  app.bus.subscribeAll((m) => {
    if (m.type !== "agent_status" || m.browser !== null) return;
    for (const s of [...(members.get(m.agent) ?? [])]) s.end("agent ended");
  });

  /** Unknown, not an agent, terminated, archived or the Browser setting off: the same 404, so nothing leaks (D9). */
  async function findAgent(request: FastifyRequest, reply: FastifyReply) {
    const ref = normaliseRef((request.params as z.infer<typeof paramsSchema>).ref);
    const row = ref ? await app.store.agentByRef(ref, request.viewer) : undefined;
    if (!row || row.terminatedAt || row.archivedAt) return notFound(reply);
    if (!(await app.configStore.browserOf(row.ref)).enabled) return notFound(reply);
    // The setting is on: an `off` its last remove left reads sleeping before the view reads it (the config change's
    // own `settingOn` may not have landed yet). Only then: `settingOn` waits its turn behind a start in flight.
    if (browsers.state(row.id) === "off") await browsers.settingOn(row.id);
    // Archive and terminate stop only a loaded runtime (`runtimes.get`), and it's that runtime's status frame
    // (`browser: null`) that closes the viewers: a viewer keeps the runtime loaded.
    await app.runtimes.load(row.id);
    targets.set(request, { id: row.id, ref: row.ref });
  }

  app.get(
    "/api/agents/:ref/viewport",
    {
      websocket: true,
      preValidation: checkUpgrade(app, { untrustedOrigin: 403 }),
      preHandler: findAgent,
      schema: { params: paramsSchema, querystring: querySchema },
    },
    (socket, request) => {
      const user = request.user;
      const target = targets.get(request);
      if (!user || !target) return socket.close(1008, "unauthorized");
      const { id: agentId, ref: agent } = target;
      const log = request.log;
      const socketId = randomUUID();
      const maxFps =
        (request.query as z.infer<typeof querySchema>).maxFps ?? CAPTURE.defaultFps.desktop;
      /** The last `browser` message sent: the session's `starting` and the manager's are one message. */
      let lastBrowser: string | undefined;

      // Parsed through the wire schema: a field the schema doesn't name never goes out.
      const send = (m: ViewportServerMessage) => {
        if (socket.readyState !== socket.OPEN) return;
        const parsed = viewportServerMessageSchema.safeParse(m);
        if (!parsed.success)
          return log.error({ agent, code: "bad_server_message" }, "viewport message dropped");
        const json = JSON.stringify(parsed.data);
        if (m.type === "browser") {
          if (json === lastBrowser) return;
          lastBrowser = json;
        }
        socket.send(json);
      };
      const closeWith = (code: number, reason: string) => {
        if (socket.readyState === socket.OPEN) socket.close(code, reason);
      };

      const view = views.open(agentId, {
        send,
        maxFps,
        off: () => closeWith(1000, "browser off"),
      });
      const handle: ViewerHandle = {
        socketId,
        user: { id: user.id, ref: user.ref, name: user.name },
        send,
        sendInput: (input) =>
          void view
            .command(input)
            .catch(() =>
              log.error({ agent, code: "viewport_input_failed" }, "viewport input failed"),
            ),
        ping: () => {
          if (socket.readyState === socket.OPEN) socket.ping();
        },
        close: () => socket.close(1000, "closed"),
      };

      const member: Member = { end: (reason) => closeWith(1000, reason) };
      let set = members.get(agent);
      if (!set) {
        set = new Set();
        members.set(agent, set);
      }
      set.add(member);
      // S10 §9.4: disabling the user closes this socket, as on /api/ws.
      const offUser = app.bus.onUserClose(user.id, () => closeWith(1008, "user disabled"));
      // A Chief of Staff's status frames go to its owner's sockets only, so its `browser: null` reaches this socket here.
      const offOwn = app.bus.subscribeUser(user.id, (m) => {
        if (m.type === "agent_status" && m.agent === agent && m.browser === null)
          closeWith(1000, "agent ended");
      });
      const detach = sessions.attach(agentId, handle);
      // Once subscribed, one re-check: a disable, archive, terminate or setting change that committed between the
      // upgrade's checks and the listeners above was missed by them.
      void Promise.all([
        app.userAdmin.isDisabled(user.id),
        app.store.agentByIdSystem(agentId),
        app.configStore.browserOf(agent),
      ])
        .then(([disabled, row, browser]) => {
          if (disabled) closeWith(1008, "user disabled");
          else if (!row || row.terminatedAt || row.archivedAt || !browser.enabled)
            closeWith(1000, "agent ended");
        })
        .catch(() =>
          log.error({ agent, code: "viewport_recheck_failed" }, "viewport re-check failed"),
        );

      socket.on("pong", () => sessions.pong(agentId, socketId));
      socket.on("close", () => {
        const s = members.get(agent);
        s?.delete(member);
        if (s?.size === 0) members.delete(agent);
        view.close();
        offUser();
        offOwn();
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
        if (m.type === "ack") return view.ack(m.seq);
        if (m.type === "config") return view.setMaxFps(m.maxFps);
        void sessions.handle(agentId, socketId, m);
      });
    },
  );
}
