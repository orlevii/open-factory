import { randomUUID } from "node:crypto";
import {
  clientMessageSchema,
  normaliseRef,
  type PushView,
  parseTaskKey,
  type ServerMessage,
  taskKey,
} from "@open-factory/shared";
import type { FastifyInstance } from "fastify";
import { checkUpgrade } from "./upgrade-auth.ts";

/** A reported view with its agent ref or task key in canonical form (the form bursts carry); a malformed one shows nothing. */
function viewOf(view: PushView | null): PushView | null {
  if (!view) return null;
  if (view.kind === "inbox") return view;
  if (view.kind === "task") {
    const n = parseTaskKey(view.key);
    return n === null ? null : { kind: "task", key: taskKey(n) };
  }
  const agent = normaliseRef(view.agent);
  return agent ? { ...view, agent } : null;
}

/** Client frames on every WebSocket route (`/api/ws`, the viewport); app.ts sets it as `ws`'s `maxPayload`. */
export const MAX_FRAME_BYTES = 64 * 1024;
/** Above this many missing events a subscriber gets `resync` instead of a replay (spec §10). */
export const REPLAY_LIMIT = 1000;

/** `/api/ws`. The `@fastify/websocket` plugin is registered once around it and the viewport route (app.ts). */
export async function wsRoutes(app: FastifyInstance) {
  app.get("/api/ws", { websocket: true, preValidation: checkUpgrade(app) }, (socket, request) => {
    const userId = request.user?.id;
    if (!userId) return socket.close(1008, "unauthorized");
    const viewer = request.viewer;
    const sessionId = request.sessionId;
    // Bus listeners can fire after the socket closed.
    const send = (m: ServerMessage) => {
      if (socket.readyState === socket.OPEN) socket.send(JSON.stringify(m));
    };
    const socketId = randomUUID();
    const unsubs = new Map<string, () => void>();
    /** U3 §11.3: per subscribed agent, the live snapshot once its replay is done (a `live_snapshot` answer). */
    const snapshots = new Map<string, () => ServerMessage | undefined>();
    // Bumped by every subscribe and unsubscribe: a subscribe that resumes after an await and finds a newer
    // generation was superseded (by a later subscribe or an unsubscribe) and must not register anything.
    const generations = new Map<string, number>();
    let closed = false;
    // agent_status, supervisor and the global `*_changed` frames (I2: `config_changed`) go to every socket.
    const offAll = app.bus.subscribeAll(send);
    const offUser = app.bus.subscribeUser(userId, send); // S8: a user's read changes go to their own sockets only
    // S10 §9.4: disabling the user closes this socket; close() moves readyState off OPEN, so `send` stops at once.
    const offClose = app.bus.onUserClose(userId, () => socket.close(1008, "user disabled"));
    // A disable that committed between the upgrade's getUser and the line above missed this socket.
    void app.userAdmin
      .isDisabled(userId)
      .then((disabled) => {
        if (disabled && socket.readyState === socket.OPEN) socket.close(1008, "user disabled");
      })
      .catch((err) => request.log.error({ err }, "disabled re-check failed"));
    socket.on("close", () => {
      closed = true;
      app.presence.drop(userId, socketId);
      offAll();
      offUser();
      offClose();
      for (const u of unsubs.values()) u();
      unsubs.clear();
    });
    const nextGeneration = (agent: string) => {
      const g = (generations.get(agent) ?? 0) + 1;
      generations.set(agent, g);
      return g;
    };
    const stop = (agent: string) => {
      unsubs.get(agent)?.();
      unsubs.delete(agent);
      snapshots.delete(agent);
    };

    /**
     * Gap-free subscribe (spec §10): 1. register on the bus and buffer, 2. read the DB, 3. drain the buffer
     * skipping seqs already sent, 4. stream live. Events are published after commit in seq order, so every
     * event is either in the DB read or in the buffer.
     */
    async function subscribe(agent: string, afterSeq: number) {
      const gen = nextGeneration(agent);
      stop(agent); // the newer request supersedes the older one now, replay included
      const current = () => !closed && generations.get(agent) === gen;
      const failed = (err: unknown) => {
        send({ type: "error", code: "internal_error", message: `Could not subscribe to ${agent}` });
        throw err;
      };
      const rt = await app.runtimes
        .byRef(agent, viewer)
        .catch((err) => (current() ? failed(err) : undefined));
      if (!current()) return;
      if (!rt)
        return send({ type: "error", code: "agent_not_found", message: "No agent at this ref" });
      let live = false;
      let cancelled = false;
      let lastSent = afterSeq;
      const buffer: ServerMessage[] = [];
      const forward = (m: ServerMessage) => {
        if (cancelled) return;
        if (m.type === "session_event") {
          if (m.event.seq <= lastSent) return;
          lastSent = m.event.seq;
        }
        send(m);
      };
      // U3 §11.3: live frames that arrive during the replay are dropped; the snapshot sent after it supersedes them.
      const off = app.bus.subscribe(rt.agent.id, (m) => {
        if (live) forward(m);
        else if (m.type !== "live") buffer.push(m);
      });
      // A later subscribe or unsubscribe for this agent (or a close) stops this one, replay included.
      unsubs.set(agent, () => {
        cancelled = true;
        buffer.length = 0;
        off();
      });
      try {
        send(rt.statusFrame());
        send({ type: "queue", agent, items: rt.queueItems() });
        const last = await app.store.lastSeq(rt.agent.id);
        if (last - afterSeq > REPLAY_LIMIT) {
          if (cancelled) return;
          send({ type: "resync", agent });
          lastSent = last;
        } else {
          const rows = await app.store.after(rt.agent.id, afterSeq, REPLAY_LIMIT);
          for (const event of rows) forward({ type: "session_event", agent, event });
        }
        for (const m of buffer.splice(0)) forward(m);
        // After the replay and the drain, in the same tick: the text so far, then live patches (U3 §11.3).
        forward(rt.liveSnapshot());
        live = true;
        snapshots.set(agent, () => (cancelled ? undefined : rt.liveSnapshot()));
      } catch (err) {
        if (cancelled) return; // superseded or closed meanwhile: nobody is waiting for this one
        stop(agent);
        failed(err);
      }
    }

    socket.on("message", (raw) => {
      let parsed: ReturnType<typeof clientMessageSchema.safeParse>;
      try {
        parsed = clientMessageSchema.safeParse(JSON.parse(String(raw)));
      } catch {
        return send({ type: "error", code: "bad_message", message: "Message is not valid JSON" });
      }
      if (!parsed.success)
        return send({ type: "error", code: "bad_message", message: "Unknown message" });
      const m = parsed.data;
      if (m.type === "ping") return send({ type: "pong" });
      if (m.type === "visibility")
        return app.presence.set(userId, socketId, m.visible, viewOf(m.view), sessionId);
      // The canonical (lowercase) ref keys every map and appears in every frame sent back.
      const agent = normaliseRef(m.agent);
      if (!agent) {
        if (m.type === "subscribe")
          send({ type: "error", code: "agent_not_found", message: "No agent at this ref" });
        return;
      }
      if (m.type === "subscribe")
        void subscribe(agent, m.afterSeq).catch((err) =>
          request.log.error({ err }, "subscribe failed"),
        );
      else if (m.type === "unsubscribe") {
        nextGeneration(agent);
        stop(agent);
      } else if (m.type === "live_snapshot") {
        // Only for an agent this socket is subscribed to and caught up on: the same reach as its live frames.
        const snapshot = snapshots.get(agent)?.();
        if (snapshot) send(snapshot);
      }
    });
    send({ type: "hello", userId });
  });
}
