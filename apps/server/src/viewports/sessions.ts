import type {
  HandbackReason,
  ViewportClientMessage,
  ViewportInput,
  ViewportServerMessage,
} from "@open-factory/shared";
import { mentionOf } from "@open-factory/shared/mentions";
import type { FastifyBaseLogger } from "fastify";
import { type TakeoverBackgroundTask, TakeoverRefusedError } from "../agents/errors.ts";
import type { TakeoverEnded, TakeoverState } from "../agents/takeover.ts";

/** Viewport spec §4.3, §5 and the plan's numbers. */
export const IDLE_MS = 10 * 60_000;
export const IDLE_WARN_MS = 9 * 60_000;
export const GRACE_MS = 2 * 60_000;
export const PING_MS = 20_000;
const PINGS_MISSED_TO_CLOSE = 2;
/** An automatic hand-back whose write failed is tried again after this. */
const RETRY_MS = 30_000;
/** A `stop_failed` that found the driver in its grace is told to that user's next socket within this. */
const PENDING_REFUSAL_MS = 30_000;
const FACTORY = "@factory";

export type ViewerUser = { id: string; ref: string; name: string };

/** The driver's browser commands (browser spec §7.3): driver-only, as mouse and key input are. */
export type BrowserCommand = Extract<
  ViewportClientMessage,
  { type: "tab_activate" | "tab_close" | "navigate" | "paste" | "hit" }
>;

/**
 * One viewer socket, as the route (Task 2.5) hands it over. `send`, `sendInput`, `ping` and `close` must not throw
 * (a closed socket drops the frame). Sessions still guard each call, so one failing socket never stops the others
 * or a state change.
 */
export type ViewerHandle = {
  socketId: string;
  user: ViewerUser;
  send(m: ViewportServerMessage): void;
  /** Forwards the driver's input or command to the browser. Only ever called for the driver's socket while driving. */
  sendInput(i: ViewportInput | BrowserCommand): void;
  /** Sends a WebSocket ping; the route reports the pong through `ViewportSessions.pong`. */
  ping(): void;
  /** Closes the socket (two missed pongs, or the agent ended). The route's later `Detach` is then a no-op. */
  close(): void;
};

export type Detach = () => void;

/** The part of `AgentRuntime` the control session drives (spec §5). */
export type SessionRuntime = {
  beginTakeover(t: {
    by: string;
    name: string;
    stopBackground?: boolean;
    device?: string;
  }): Promise<TakeoverState>;
  endTakeover(e: { by: string; reason: HandbackReason; note?: string }): Promise<void>;
  onTakeover(listener: (s: TakeoverState | undefined, ended?: TakeoverEnded) => void): () => void;
  recordDriverMoved(m: { by: string; from?: string; to?: string }): Promise<void>;
};

/** Injectable clock: `set` returns its own cancel. The default uses the globals at call time (fake timers apply). */
export type SessionClock = { now(): number; set(fn: () => void, ms: number): () => void };

const systemClock: SessionClock = {
  now: () => Date.now(),
  set: (fn, ms) => {
    const h = setTimeout(fn, ms);
    h.unref?.();
    return () => clearTimeout(h);
  },
};

/** The agent's built-in browser, as a Take over needs it (browser spec §7.3, P11). */
export type SessionBrowser = {
  /** The manager's state now ("awake" needs no start). */
  state(agentId: string): string;
  /** A Take over's start: never bounded at 4 s (it waits for an image pull); rejects when the start fails. */
  ensureAwake(agentId: string): Promise<unknown>;
};

export type ViewportSessionsDeps = {
  /** The agent's runtime, loaded on first use; undefined when the agent is gone. */
  runtimeOf(agentId: string): Promise<SessionRuntime | undefined>;
  /** Without it a Take over starts nothing (the browser is someone else's to start). */
  browser?: SessionBrowser;
  log: Pick<FastifyBaseLogger, "error" | "warn">;
  clock?: SessionClock;
  /**
   * A drive began, moved to another socket or ended: the view lets go of the mouse buttons the last driver held. Must
   * not throw (a throw is logged).
   */
  onDriveChange?(agentId: string): void;
};

type Timer = { cancel: () => void };

/** The human driving. A new object per takeover: timers and runtime events check they still belong to it. */
type Driver = {
  user: ViewerUser;
  /** The driving socket; undefined during the grace. */
  socketId?: string;
  since: string;
  device?: string;
  /** The runtime reported `held`. */
  held: boolean;
  pausingFor?: TakeoverState["pausingFor"];
  /** The runtime is stopping the agent's background work for this takeover (Stop and take over, §5.2). */
  stopping: boolean;
  idleAt: number;
  /** The idle countdown is showing (from 9 minutes on). */
  idleWarned: boolean;
  idleWarn?: Timer;
  idle?: Timer;
  graceUntil?: number;
  grace?: Timer;
  /** An upgrade found this takeover gone and adopted the runtime's fresh one as a new driver (see `upgrade`). */
  replaced?: boolean;
  /** This takeover is starting the browser (P11): input waits, and a hand-back cancels. */
  starting?: boolean;
};

type Socket = { v: ViewerHandle; ping?: Timer; outstanding: boolean; missed: number };

type Session = {
  agentId: string;
  sockets: Map<string, Socket>;
  driver?: Driver;
  runtime?: SessionRuntime;
  unsubscribe?: () => void;
  /** The distinct viewers last sent to the driver. */
  viewersKey?: string;
};

/** Picked field by field: a task's command never reaches a viewer. */
const toWireBackground = (b: TakeoverBackgroundTask[]) =>
  b.map(({ taskId, kind, description }) => ({ taskId, kind, description }));

type Refused = Extract<ViewportServerMessage, { type: "refused" }>;

/** The runtime is on a Stop and take over's stop path: tasks to stop, until held or refused `stop_failed`. */
const isStopping = (state: TakeoverState) => (state.stopping?.length ?? 0) > 0;

/**
 * Viewport spec §4.3: one control session per agent, in memory. It owns the driver, the idle and grace timers, the
 * pings, and the takeover handshake with the runtime. Everything for one agent runs in order on one promise chain, so
 * a take over never interleaves with a hand back, nor a socket close with a timer. Typed input and notes never reach a
 * log line.
 */
export class ViewportSessions {
  private readonly sessions = new Map<string, Session>();
  private readonly chains = new Map<string, Promise<void>>();
  /** Per agent: a `stop_failed` no socket of the driver's user heard (the grace), kept for their next attach. */
  private readonly pendingRefusals = new Map<
    string,
    { userId: string; msg: Refused; until: number }
  >();
  private readonly clock: SessionClock;

  constructor(private readonly d: ViewportSessionsDeps) {
    this.clock = d.clock ?? systemClock;
  }

  /** A socket opens on this agent's viewport. The returned `Detach` is called when it closes (idempotent). */
  attach(agentId: string, handle: ViewerHandle): Detach {
    const viewer = this.guarded(agentId, handle);
    void this.enqueue(agentId, () => this.attached(agentId, viewer));
    let done = false;
    return () => {
      if (done) return;
      done = true;
      void this.enqueue(agentId, async () => this.gone(agentId, viewer.socketId));
    };
  }

  /** A parsed client message. `ack` and `config` are the route's business and ignored here. */
  handle(agentId: string, socketId: string, msg: ViewportClientMessage): Promise<void> {
    return this.enqueue(agentId, async () => {
      const s = this.sessions.get(agentId);
      const sock = s?.sockets.get(socketId);
      if (!s || !sock) return;
      switch (msg.type) {
        // The note and the device are written to jsonb, which refuses a lone surrogate: each becomes U+FFFD.
        case "take_over":
          return this.takeOver(
            s,
            sock.v,
            msg.device === undefined ? msg : { ...msg, device: msg.device.toWellFormed() },
          );
        case "hand_back":
          return this.handBack(s, sock.v, msg.note?.toWellFormed());
        case "keepalive":
          if (!this.isDriver(s, socketId))
            return sock.v.send({ type: "error", code: "not_driver" });
          // Not while pausing: a pausing that never holds still ends on idle.
          if (!s.driver?.held) return;
          return this.resetIdle(s);
        case "mouse":
        case "key":
        case "tab_activate":
        case "tab_close":
        case "navigate":
        case "paste":
        case "hit":
          return this.input(s, sock.v, msg);
        case "ack":
        case "config":
          return;
      }
    });
  }

  /** The socket answered a ping. */
  pong(agentId: string, socketId: string): void {
    const sock = this.sessions.get(agentId)?.sockets.get(socketId);
    if (!sock) return;
    sock.outstanding = false;
    sock.missed = 0;
  }

  /** Resolves once the work queued so far for this agent has run. */
  settled(agentId: string): Promise<void> {
    return this.chains.get(agentId) ?? Promise.resolve();
  }

  /** The handle with every call guarded: a throwing socket is logged and skipped. */
  private guarded(agentId: string, h: ViewerHandle): ViewerHandle {
    const safe =
      <A extends unknown[]>(what: string, fn: (...a: A) => void) =>
      (...a: A) => {
        try {
          fn(...a);
        } catch (err) {
          this.d.log.warn({ err, agent: agentId }, `viewport socket ${what} failed`);
        }
      };
    return {
      socketId: h.socketId,
      user: h.user,
      send: safe("send", (m) => h.send(m)),
      sendInput: safe("input", (i) => h.sendInput(i)),
      ping: safe("ping", () => h.ping()),
      close: safe("close", () => h.close()),
    };
  }

  // --- serialisation ---

  private enqueue(agentId: string, job: () => Promise<void> | void): Promise<void> {
    const prev = this.chains.get(agentId) ?? Promise.resolve();
    const next = prev.then(job).catch((err) => {
      this.d.log.error({ err, agent: agentId }, "viewport session step failed");
    });
    this.chains.set(agentId, next);
    void next.then(() => {
      if (this.chains.get(agentId) === next) this.chains.delete(agentId);
    });
    return next;
  }

  /** A timer's callback: queued, and dropped unless the driver and the timer are still current. */
  private timer(
    s: Session,
    d: Driver,
    ms: number,
    pick: (d: Driver) => Timer | undefined,
    fire: () => Promise<void> | void,
  ): Timer {
    const t: Timer = {
      cancel: this.clock.set(() => {
        void this.enqueue(s.agentId, () => {
          if (this.sessions.get(s.agentId) !== s || s.driver !== d || pick(d) !== t) return;
          return fire();
        });
      }, ms),
    };
    return t;
  }

  // --- sockets ---

  private async attached(agentId: string, v: ViewerHandle) {
    let s = this.sessions.get(agentId);
    if (!s) {
      s = { agentId, sockets: new Map() };
      this.sessions.set(agentId, s);
    }
    const sock: Socket = { v, outstanding: false, missed: 0 };
    s.sockets.set(v.socketId, sock);
    this.schedulePing(s, sock);
    await this.subscribe(s);
    const d = s.driver;
    if (d && d.socketId === undefined && d.user.id === v.user.id) {
      // A reconnect within the grace drives again; the idle timer kept running (D5).
      d.socketId = v.socketId;
      this.clearGrace(d);
      this.broadcast(s);
      return;
    }
    v.send(this.control(s, v.socketId));
    this.viewersChanged(s);
    const pending = this.pendingRefusals.get(agentId);
    if (pending && pending.userId === v.user.id) {
      this.pendingRefusals.delete(agentId);
      if (this.clock.now() < pending.until) v.send(pending.msg);
    }
  }

  /** The socket is gone: closed by the client, or by us after missed pongs or an ended agent. */
  private gone(agentId: string, socketId: string) {
    const s = this.sessions.get(agentId);
    const sock = s?.sockets.get(socketId);
    if (!s || !sock) return;
    s.sockets.delete(socketId);
    sock.ping?.cancel();
    const d = s.driver;
    if (d && d.socketId === socketId) {
      d.socketId = undefined;
      this.startGrace(s, d);
      this.broadcast(s);
    } else this.viewersChanged(s);
    this.release(s);
  }

  private schedulePing(s: Session, sock: Socket) {
    sock.ping = {
      cancel: this.clock.set(() => {
        void this.enqueue(s.agentId, () => {
          if (s.sockets.get(sock.v.socketId) !== sock) return;
          if (sock.outstanding) sock.missed++;
          if (sock.missed >= PINGS_MISSED_TO_CLOSE) {
            this.gone(s.agentId, sock.v.socketId);
            sock.v.close();
            return;
          }
          sock.outstanding = true;
          sock.v.ping();
          this.schedulePing(s, sock);
        });
      }, PING_MS),
    };
  }

  /**
   * Attach to the runtime's takeover events once per agent, while the session lives. A runtime that can't be loaded
   * is logged and tried again on the next take over; watching goes on.
   */
  private async subscribe(s: Session) {
    if (s.unsubscribe) return s.runtime;
    const rt = await this.d.runtimeOf(s.agentId).catch((err) => {
      this.d.log.error({ err, agent: s.agentId }, "loading the runtime for a viewport failed");
      return undefined;
    });
    if (!rt || s.unsubscribe || this.sessions.get(s.agentId) !== s) return s.runtime;
    s.runtime = rt;
    s.unsubscribe = rt.onTakeover((state, ended) => {
      // The driver when the runtime spoke: an end we already applied (see `afterEnd`) must not end the next driver.
      const at = s.driver;
      void this.enqueue(s.agentId, () => this.runtimeEvent(s, state, ended, at));
    });
    return rt;
  }

  /** Nobody watching and nobody driving: the session and its runtime listener go. */
  private release(s: Session) {
    if (s.sockets.size > 0 || s.driver) return;
    s.unsubscribe?.();
    s.unsubscribe = undefined;
    s.runtime = undefined;
    if (this.sessions.get(s.agentId) === s) this.sessions.delete(s.agentId);
  }

  // --- messages ---

  private isDriver(s: Session, socketId: string) {
    return s.driver !== undefined && s.driver.socketId === socketId;
  }

  private async takeOver(
    s: Session,
    v: ViewerHandle,
    msg: Extract<ViewportClientMessage, { type: "take_over" }>,
  ) {
    // Told apart by socket and phase, never by user alone (§4.3).
    const d = s.driver;
    if (d) {
      if (d.user.id !== v.user.id) return v.send({ type: "refused", code: "driver_present" });
      if (d.socketId !== v.socketId) return this.move(s, d, v, msg.device);
      if (!d.held && msg.stopBackground) return this.upgrade(s, d, v);
      // The driver's Retry on a browser that went down (it dropped, or its start failed meanwhile): start it again.
      if (!d.starting && this.browserDown(s)) return this.startBrowser(s, d);
      return v.send(this.control(s, v.socketId));
    }
    const rt = await this.subscribe(s);
    // The runtime could not be loaded (gone, or a load error, already logged): the wire has no better code than this.
    if (!rt) return v.send({ type: "refused", code: "agent_ended" });
    let state: TakeoverState;
    try {
      state = await rt.beginTakeover({
        by: mentionOf(v.user.ref),
        name: v.user.name,
        ...(msg.stopBackground ? { stopBackground: true } : {}),
        ...(msg.device ? { device: msg.device } : {}),
      });
    } catch (err) {
      if (err instanceof TakeoverRefusedError)
        v.send({
          type: "refused",
          code: err.code,
          ...(err.background ? { background: toWireBackground(err.background) } : {}),
        });
      else this.d.log.error({ err, agent: s.agentId }, "viewport take over failed");
      v.send(this.control(s, v.socketId));
      return;
    }
    // A close of the asker's socket meanwhile is queued behind this step, and starts the grace.
    const d2 = this.startDrive(s, v, state, msg.device);
    // P11: a Take over starts a browser that isn't awake, after the takeover began (so the agent is cut and the
    // takeover holds the browser up while it starts).
    if (this.d.browser && this.d.browser.state(s.agentId) !== "awake") this.startBrowser(s, d2);
  }

  /** The browser isn't there to drive and nothing starts it: sleeping, or unreachable after a drop or a failure. */
  private browserDown(s: Session) {
    const state = this.d.browser?.state(s.agentId);
    return state === "sleeping" || state === "unreachable";
  }

  /**
   * Starts the browser for this drive (browser spec §7.3): every socket hears `starting`, and the start runs outside
   * the agent's chain, so a hand-back (Cancel) is never queued behind an image pull. Its end comes back through the
   * chain and applies only to this same drive.
   */
  private startBrowser(s: Session, d: Driver) {
    const b = this.d.browser;
    if (!b) return;
    d.starting = true;
    for (const { v } of s.sockets.values()) v.send({ type: "browser", state: "starting" });
    let start: Promise<unknown>;
    try {
      start = b.ensureAwake(s.agentId);
    } catch (err) {
      start = Promise.reject(err);
    }
    start.then(
      () =>
        void this.enqueue(s.agentId, () => {
          if (s.driver === d) d.starting = false;
        }),
      (err: unknown) => void this.enqueue(s.agentId, () => this.startFailed(s, d, err)),
    );
  }

  /** A Take over's start failed (design B6): the driver is told, and the takeover ends as `cancelled`. */
  private async startFailed(s: Session, d: Driver, err: unknown) {
    if (s.driver !== d || !d.starting) return;
    d.starting = false;
    this.d.log.warn(
      { agent: s.agentId, code: (err as { code?: unknown } | null)?.code ?? "failed" },
      "viewport take over could not start the browser",
    );
    for (const { v } of s.sockets.values())
      if (v.user.id === d.user.id) v.send({ type: "error", code: "start_failed" });
    const by = mentionOf(d.user.ref);
    try {
      await s.runtime?.endTakeover({ by, reason: "cancelled" });
    } catch (e) {
      // Still theirs to Cancel: the drive stays, with no browser to drive.
      this.d.log.error({ err: e, agent: s.agentId }, "viewport cancel after a failed start failed");
      return;
    }
    this.afterEnd(s, d, by, "cancelled");
  }

  /**
   * Stop and take over from the driver's own socket while pausing (§4.3, §5.2): the runtime upgrades the open takeover
   * in place, so the drive stays as it is (same driver, `pausing`); `held` or a `stop_failed` end comes through the
   * runtime's events. A refusal (it was held meanwhile) changes nothing here: the drive goes on.
   *
   * The runtime may have ended the takeover just before this job ran (its 10 s stop timer; that `ended` event is
   * queued behind this step). It then starts a fresh Stop and take over for this user's explicit request, told apart
   * by its `since`. That one is adopted as a new driver on this socket, as a fresh take over would be: new timers,
   * and the old takeover's queued events find their driver replaced, so they end nothing (its `stop_failed` is still
   * told, see `runtimeEvent`).
   */
  private async upgrade(s: Session, d: Driver, v: ViewerHandle) {
    let state: TakeoverState;
    try {
      if (!s.runtime) throw new Error("no runtime for a pausing takeover");
      state = await s.runtime.beginTakeover({
        by: mentionOf(d.user.ref),
        name: d.user.name,
        stopBackground: true,
      });
    } catch (err) {
      if (!(err instanceof TakeoverRefusedError))
        this.d.log.error({ err, agent: s.agentId }, "viewport stop and take over failed");
      v.send(this.control(s, v.socketId));
      return;
    }
    if (s.driver !== d) return;
    if (state.since.toISOString() === d.since) return this.applyState(s, d, state);
    this.endDrive(s, d);
    d.replaced = true;
    const nd = this.startDrive(s, v, state, d.device);
    // A start under way goes on for the adopted drive (ensureAwake shares the start in flight).
    if (d.starting) this.startBrowser(s, nd);
  }

  /** A takeover the runtime began for this socket's user becomes the drive: timers armed, everyone told. */
  private startDrive(s: Session, v: ViewerHandle, state: TakeoverState, device?: string): Driver {
    const nd: Driver = {
      user: v.user,
      socketId: v.socketId,
      since: state.since.toISOString(),
      ...(device ? { device } : {}),
      held: state.phase === "held",
      ...(state.pausingFor ? { pausingFor: state.pausingFor } : {}),
      stopping: isStopping(state),
      idleAt: 0,
      idleWarned: false,
    };
    s.driver = nd;
    this.driveChanged(s);
    this.armIdle(s, nd);
    s.viewersKey = undefined;
    this.broadcast(s);
    return nd;
  }

  /** "Drive here": the driver's own user takes the drive to another socket. No hand-back; both timers restart. */
  private async move(s: Session, d: Driver, v: ViewerHandle, device?: string) {
    const from = d.device;
    d.socketId = v.socketId;
    this.driveChanged(s);
    if (device) d.device = device;
    else delete d.device;
    this.clearGrace(d);
    this.armIdle(s, d);
    s.viewersKey = undefined;
    this.broadcast(s);
    try {
      await s.runtime?.recordDriverMoved({
        by: mentionOf(d.user.ref),
        ...(from ? { from } : {}),
        ...(device ? { to: device } : {}),
      });
    } catch (err) {
      this.d.log.error({ err, agent: s.agentId }, "recording a viewport drive move failed");
    }
  }

  private async handBack(s: Session, v: ViewerHandle, note: string | undefined) {
    const d = s.driver;
    if (!d || d.socketId !== v.socketId) return v.send({ type: "error", code: "not_driver" });
    const by = mentionOf(d.user.ref);
    // Cancel while the browser starts (P11) is a cancel, as while pausing: nothing was done.
    const done = d.held && !d.starting;
    const reason = done ? "handed_back" : "cancelled";
    try {
      await s.runtime?.endTakeover({ by, reason, ...(done && note ? { note } : {}) });
    } catch (err) {
      // The note stays out of the log line. The drive stays theirs, and they are told, so they can try again.
      this.d.log.error({ err, agent: s.agentId }, "viewport hand back failed");
      v.send({ type: "error", code: "hand_back_failed" });
      v.send(this.control(s, v.socketId));
      return;
    }
    this.afterEnd(s, d, by, reason);
  }

  /**
   * A successful endTakeover ends the drive here and now, whether or not the runtime's `ended` event comes (it doesn't
   * when the runtime had no takeover left). The event, when it comes, then finds this driver gone and does nothing.
   */
  private afterEnd(s: Session, d: Driver, by: string, reason: HandbackReason) {
    if (s.driver !== d) return;
    this.finishDrive(s, d, by, reason);
    this.release(s);
  }

  /** The drive is over: state first, then `handed_back` and a watching control to every socket. */
  private finishDrive(s: Session, d: Driver, by: string, reason: HandbackReason) {
    this.endDrive(s, d);
    for (const { v } of s.sockets.values()) v.send({ type: "handed_back", by, reason });
    this.broadcast(s);
  }

  private input(s: Session, v: ViewerHandle, msg: ViewportInput | BrowserCommand) {
    const d = s.driver;
    if (!d || d.socketId !== v.socketId) return v.send({ type: "error", code: "not_driver" });
    if (!d.held) return v.send({ type: "error", code: "pausing" });
    this.resetIdle(s);
    // No browser yet to take it: dropped (the driver sees `starting`).
    if (d.starting) return;
    v.sendInput(msg);
  }

  // --- runtime events ---

  private runtimeEvent(
    s: Session,
    state: TakeoverState | undefined,
    ended: TakeoverEnded | undefined,
    at: Driver | undefined,
  ) {
    if (this.sessions.get(s.agentId) !== s) return;
    // An event about a driver already ended here (and maybe replaced) is stale for the current one.
    const d = at && at !== s.driver ? undefined : s.driver;
    if (ended && "refused" in ended) {
      const refused: Refused = {
        type: "refused",
        code: ended.refused,
        background: toWireBackground(ended.background),
      };
      // The takeover an upgrade replaced (see `upgrade`): its stop did fail, but the new drive goes on.
      if (at?.replaced) return this.tellUser(s, at.user, refused);
      if (!d) return;
      this.endDrive(s, d);
      this.tellUser(s, d.user, refused);
      this.broadcast(s);
      this.release(s);
      return;
    }
    if (ended) {
      if (d) {
        const by =
          ended.reason === "handed_back" || ended.reason === "cancelled"
            ? mentionOf(d.user.ref)
            : FACTORY;
        this.finishDrive(s, d, by, ended.reason);
      }
      if (ended.reason === "agent_ended") this.closeAll(s);
      this.release(s);
      return;
    }
    if (state && d) this.applyState(s, d, state);
  }

  /**
   * A refusal for the driver's user reaches each of their sockets (§4.3: "the driver's socket(s)"). With none open
   * (the grace) it waits for their next attach, for a while.
   */
  private tellUser(s: Session, user: ViewerUser, msg: Refused) {
    let told = false;
    for (const { v } of s.sockets.values())
      if (v.user.id === user.id) {
        v.send(msg);
        told = true;
      }
    if (told) this.pendingRefusals.delete(s.agentId);
    else
      this.pendingRefusals.set(s.agentId, {
        userId: user.id,
        msg,
        until: this.clock.now() + PENDING_REFUSAL_MS,
      });
  }

  /**
   * A phase change of the current takeover (pausing → held, what it waits for, or a stop under way) reaches every
   * socket.
   */
  private applyState(s: Session, d: Driver, state: TakeoverState) {
    if (state.by !== mentionOf(d.user.ref)) return;
    const held = state.phase === "held";
    const stopping = isStopping(state);
    if (held === d.held && state.pausingFor === d.pausingFor && stopping === d.stopping) return;
    d.held = held;
    d.stopping = stopping;
    if (state.pausingFor) d.pausingFor = state.pausingFor;
    else delete d.pausingFor;
    this.broadcast(s);
  }

  private closeAll(s: Session) {
    const all = [...s.sockets.values()];
    s.sockets.clear();
    for (const sock of all) {
      sock.ping?.cancel();
      sock.v.close();
    }
  }

  private endDrive(s: Session, d: Driver) {
    d.idle?.cancel();
    d.idleWarn?.cancel();
    this.clearGrace(d);
    s.driver = undefined;
    s.viewersKey = undefined;
    this.driveChanged(s);
  }

  private driveChanged(s: Session) {
    try {
      this.d.onDriveChange?.(s.agentId);
    } catch (err) {
      this.d.log.error({ err, agent: s.agentId }, "viewport drive change listener failed");
    }
  }

  // --- timers ---

  private armIdle(s: Session, d: Driver) {
    d.idle?.cancel();
    d.idleWarn?.cancel();
    d.idleWarned = false;
    d.idleAt = this.clock.now() + IDLE_MS;
    d.idleWarn = this.timer(
      s,
      d,
      IDLE_WARN_MS,
      (x) => x.idleWarn,
      () => {
        d.idleWarned = true;
        this.sendDriver(s);
      },
    );
    d.idle = this.timer(
      s,
      d,
      IDLE_MS,
      (x) => x.idle,
      () => this.endAutomatically(s, d, "idle"),
    );
  }

  /** Input or keepalive from the driver. A showing countdown is cleared at once. */
  private resetIdle(s: Session) {
    const d = s.driver;
    if (!d) return;
    const warned = d.idleWarned;
    this.armIdle(s, d);
    if (warned) this.sendDriver(s);
  }

  private startGrace(s: Session, d: Driver) {
    this.clearGrace(d);
    d.graceUntil = this.clock.now() + GRACE_MS;
    d.grace = this.timer(
      s,
      d,
      GRACE_MS,
      (x) => x.grace,
      () => this.endAutomatically(s, d, "disconnected"),
    );
  }

  private clearGrace(d: Driver) {
    d.grace?.cancel();
    d.grace = undefined;
    d.graceUntil = undefined;
  }

  /** Idle or disconnected: `@factory` hands back. A failed write is tried again (the agent must not stay held). */
  private async endAutomatically(s: Session, d: Driver, reason: "idle" | "disconnected") {
    try {
      await s.runtime?.endTakeover({ by: FACTORY, reason });
    } catch (err) {
      this.d.log.error({ err, agent: s.agentId, reason }, "viewport automatic hand back failed");
      if (s.driver !== d) return;
      const retry = this.timer(
        s,
        d,
        RETRY_MS,
        (x) => (reason === "idle" ? x.idle : x.grace),
        () => this.endAutomatically(s, d, reason),
      );
      if (reason === "idle") d.idle = retry;
      else d.grace = retry;
      return;
    }
    this.afterEnd(s, d, FACTORY, reason);
  }

  // --- control frames ---

  private distinctViewers(s: Session) {
    const driverId = s.driver?.user.id;
    const names = new Map<string, string>();
    for (const { v } of s.sockets.values())
      if (v.user.id !== driverId) names.set(v.user.id, v.user.name);
    return [...names.values()];
  }

  private control(
    s: Session,
    socketId: string,
  ): Extract<ViewportServerMessage, { type: "control" }> {
    const d = s.driver;
    // The server's clock, so the client times the countdown and elapsed times without trusting its own.
    const now = new Date(this.clock.now()).toISOString();
    if (!d) return { type: "control", phase: "watching", driver: null, you: "viewer", now };
    const you = d.socketId === socketId ? "driver" : "viewer";
    const phase = d.socketId === undefined ? "grace" : d.held ? "driving" : "pausing";
    const names = you === "driver" ? this.distinctViewers(s) : [];
    return {
      type: "control",
      phase,
      driver: { ref: d.user.ref, name: d.user.name, since: d.since },
      you,
      now,
      ...(phase === "pausing" && d.pausingFor ? { pausingFor: d.pausingFor } : {}),
      ...(phase === "pausing" && d.stopping ? { stopping: true } : {}),
      ...(phase === "grace" && d.graceUntil
        ? { graceUntil: new Date(d.graceUntil).toISOString() }
        : {}),
      ...(you === "driver" && d.idleWarned ? { idleAt: new Date(d.idleAt).toISOString() } : {}),
      ...(you === "driver" ? { viewers: { count: names.length, names } } : {}),
    };
  }

  private broadcast(s: Session) {
    for (const { v } of s.sockets.values()) v.send(this.control(s, v.socketId));
    s.viewersKey = s.driver ? this.distinctViewers(s).join("\n") : undefined;
  }

  private sendDriver(s: Session) {
    const id = s.driver?.socketId;
    const sock = id ? s.sockets.get(id) : undefined;
    sock?.v.send(this.control(s, sock.v.socketId));
  }

  /** The distinct viewers changed: the driver hears of it. */
  private viewersChanged(s: Session) {
    if (!s.driver) return;
    const key = this.distinctViewers(s).join("\n");
    if (key === s.viewersKey) return;
    s.viewersKey = key;
    this.sendDriver(s);
  }
}
