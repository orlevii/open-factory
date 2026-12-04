import { createHash } from "node:crypto";
import { VIEWPORT_MAX_FPS } from "@open-factory/shared";
import type { FastifyBaseLogger } from "fastify";
import type { SessionClock } from "../viewports/sessions.ts";
import type { CdpClient } from "./cdp-client.ts";
import { frameScale } from "./input.ts";

/** Every capture threshold (spec §7.2). */
export const CAPTURE = {
  // From T-5/T-6 at 1280x800: screencast 2–3% static, 112% busy; polling 4 fps 29–35%, 8 fps 37–42%.
  busyFps: 6,
  busyForMs: 2000,
  quietForMs: 3000,
  captureTimeoutMs: 2000,
  jpegQuality: 70,
  maxWidth: 1280,
  maxHeight: 800,
  defaultFps: { desktop: 8, phone: 5 },
} as const;

/** `scale`: CSS px per frame px (the frame's metadata), for mapping the driver's input and the focus box. */
export type CaptureFrame = {
  seq: number;
  jpeg: string;
  width: number;
  height: number;
  scale: number;
};
export type CaptureViewer = { send(f: CaptureFrame): void; maxFps: number };
export type ViewerTap = { ack(seq: number): void; setMaxFps(n: number): void; remove(): void };

type Viewer = {
  send(f: CaptureFrame): void;
  maxFps: number;
  /** The seq sent and not yet acked. */
  unacked?: number;
  /** The newest frame that came while waiting for the ack; it replaces any older one. */
  pending?: CaptureFrame;
  /** Its send threw and was logged: later throws aren't. */
  warned?: boolean;
};

type ScreencastFrame = {
  data: string;
  sessionId: number;
  metadata?: { deviceWidth?: number; deviceHeight?: number; pageScaleFactor?: number };
};

const clampFps = (n: number) =>
  Number.isFinite(n) ? Math.min(VIEWPORT_MAX_FPS, Math.max(1, Math.round(n))) : 1;

const SOF = new Set([0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd, 0xce, 0xcf]);

/** A base64 JPEG's size from its SOF marker, read from the head only; undefined when not found. */
export function jpegSize(b64: string): { width: number; height: number } | undefined {
  const buf = Buffer.from(b64.slice(0, 16_384), "base64");
  if (buf[0] !== 0xff || buf[1] !== 0xd8) return undefined;
  let i = 2;
  while (i + 8 < buf.length) {
    if (buf[i] !== 0xff) return undefined;
    const marker = buf[i + 1] ?? 0;
    if (marker === 0xff) {
      i++;
      continue;
    }
    if (SOF.has(marker)) {
      const height = buf.readUInt16BE(i + 5);
      const width = buf.readUInt16BE(i + 7);
      return width > 0 && height > 0 ? { width, height } : undefined;
    }
    i += 2 + buf.readUInt16BE(i + 2);
  }
  return undefined;
}

/**
 * One capture of a browser's foreground tab, fanned out to every viewer (spec §7.2). Nothing runs without a viewer.
 * The screencast (only changed frames, each acked at once) runs while the page is quiet; when it sends more than
 * `busyFps` for `busyForMs` it stops, and `Page.captureScreenshot` is polled at the highest viewer `maxFps`, each
 * capture raced against `captureTimeoutMs`; after `quietForMs` of identical polled frames the screencast is back.
 * Each viewer is paced by its own acks: one frame in flight, and the newest one waiting.
 */
export class Capture {
  private readonly cdp: CdpClient;
  private readonly clock: SessionClock;
  private readonly log: FastifyBaseLogger;
  private readonly viewers = new Set<Viewer>();
  private target: string | undefined;
  private mode: "off" | "screencast" | "polling" = "off";
  /** Bumped on every start and stop: a callback from an older run does nothing. */
  private run = 0;
  private seq = 0;
  private latest: CaptureFrame | undefined;
  /** The viewport's CSS width, from the last screencast frame: a polled frame's scale. */
  private cssWidth: number | undefined;
  /** Screencast frame times in the last second, and since when it has been over `busyFps`. */
  private frameTimes: number[] = [];
  private busySince: number | undefined;
  /** Polling: the last polled frame's hash and when the polled frame last changed. */
  private lastHash: string | undefined;
  private lastChange = 0;
  private cancelTimer: (() => void) | undefined;
  private closed = false;
  /** Subscribed while capturing (frames) and while any viewer is there (close). */
  private offFrames: (() => void) | undefined;
  private offClose: (() => void) | undefined;

  constructor(d: { cdp: CdpClient; clock: SessionClock; log: FastifyBaseLogger }) {
    this.cdp = d.cdp;
    this.clock = d.clock;
    this.log = d.log;
  }

  /** The foreground tab's session: a running capture moves there. */
  setTarget(sessionId: string): void {
    if (sessionId === this.target) return;
    this.stop();
    this.target = sessionId;
    this.latest = undefined;
    this.start();
  }

  /**
   * After a navigation of the foreground tab (spec §7.2): polling captures again at once (a capture in flight across
   * a navigation never resolves); the screencast carries on by itself.
   */
  restart(): void {
    if (this.mode !== "polling") return;
    this.cancelTimer?.();
    this.cancelTimer = undefined;
    this.run++;
    this.poll(this.run);
  }

  addViewer(v: CaptureViewer): ViewerTap {
    const viewer: Viewer = { send: v.send, maxFps: clampFps(v.maxFps) };
    this.viewers.add(viewer);
    if (this.latest) this.deliverTo(viewer, this.latest);
    if (this.mode === "off") this.start();
    return {
      ack: (seq) => {
        if (viewer.unacked === undefined || seq < viewer.unacked) return;
        viewer.unacked = undefined;
        const next = viewer.pending;
        viewer.pending = undefined;
        if (next && this.viewers.has(viewer)) this.deliverTo(viewer, next);
      },
      setMaxFps: (n) => {
        viewer.maxFps = clampFps(n);
      },
      remove: () => {
        if (!this.viewers.delete(viewer)) return;
        if (this.viewers.size === 0) {
          this.stop();
          this.latest = undefined;
          this.offClose?.();
          this.offClose = undefined;
        }
      },
    };
  }

  private start() {
    if (this.closed || this.mode !== "off" || !this.target || this.viewers.size === 0) return;
    this.run++;
    this.offFrames ??= this.cdp.on(
      "Page.screencastFrame",
      (p: ScreencastFrame, sessionId?: string) => this.onScreencastFrame(p, sessionId),
    );
    this.offClose ??= this.cdp.onClose(() => {
      this.offClose = undefined;
      this.closed = true;
      this.stop();
    });
    const s = this.target;
    // Pipelined: neither waits on the other.
    this.cdp
      .send("Emulation.setFocusEmulationEnabled", { enabled: true }, s)
      .catch((err) => this.failed("Emulation.setFocusEmulationEnabled", err));
    this.startScreencast();
  }

  private startScreencast() {
    const s = this.target;
    if (!s) return;
    this.mode = "screencast";
    this.frameTimes = [];
    this.busySince = undefined;
    this.cdp
      .send(
        "Page.startScreencast",
        {
          format: "jpeg",
          quality: CAPTURE.jpegQuality,
          maxWidth: CAPTURE.maxWidth,
          maxHeight: CAPTURE.maxHeight,
        },
        s,
      )
      .catch((err) => this.failed("Page.startScreencast", err));
  }

  private stop() {
    this.offFrames?.();
    this.offFrames = undefined;
    if (this.mode === "off") return;
    if (this.mode === "screencast") this.stopScreencast();
    this.cancelTimer?.();
    this.cancelTimer = undefined;
    this.mode = "off";
    this.run++;
  }

  private stopScreencast() {
    const s = this.target;
    if (!s || this.closed) return;
    this.cdp.send("Page.stopScreencast", {}, s).catch(() => {}); // the tab may be gone
  }

  private onScreencastFrame(p: ScreencastFrame, sessionId: string | undefined) {
    if (this.mode !== "screencast" || sessionId !== this.target || !sessionId) return;
    // Acked at once, before anything else (prompt acks keep the screencast going).
    this.cdp.send("Page.screencastFrameAck", { sessionId: p.sessionId }, sessionId).catch(() => {});
    if (typeof p.data !== "string") return;
    const width = Math.round(p.metadata?.deviceWidth ?? 0);
    const height = Math.round(p.metadata?.deviceHeight ?? 0);
    const scale = frameScale({ kind: "screencast", pageScaleFactor: p.metadata?.pageScaleFactor });
    if (width > 0 && height > 0) {
      this.cssWidth = width * scale;
      this.fanOut(p.data, width, height, scale);
    }

    const now = this.clock.now();
    this.frameTimes.push(now);
    while ((this.frameTimes[0] ?? now) <= now - 1000) this.frameTimes.shift();
    if (this.frameTimes.length <= CAPTURE.busyFps) {
      this.busySince = undefined;
      return;
    }
    this.busySince ??= now;
    if (now - this.busySince >= CAPTURE.busyForMs) this.startPolling();
  }

  private startPolling() {
    this.stopScreencast();
    this.mode = "polling";
    this.lastHash = undefined;
    this.lastChange = this.clock.now();
    this.poll(this.run);
  }

  private maxFps() {
    let fps = 1;
    for (const v of this.viewers) fps = Math.max(fps, v.maxFps);
    return fps;
  }

  /** One capture, raced against the timeout; the next is scheduled when it settles or times out. */
  private poll(run: number) {
    const s = this.target;
    if (run !== this.run || this.mode !== "polling" || !s) return;
    const started = this.clock.now();
    let settled = false;
    const next = () => {
      if (settled) return false;
      settled = true;
      cancelTimeout();
      return run === this.run;
    };
    const cancelTimeout = this.clock.set(() => {
      // Skipped, never awaited again (a capture across a navigation never resolves).
      if (!next()) return;
      this.log.debug("browser capture timed out");
      this.schedule(run, started);
    }, CAPTURE.captureTimeoutMs);
    this.cancelTimer = cancelTimeout;
    this.cdp
      .send<{ data?: unknown }>(
        "Page.captureScreenshot",
        { format: "jpeg", quality: CAPTURE.jpegQuality, optimizeForSpeed: true },
        s,
      )
      .then(
        (r) => {
          if (!next()) return;
          if (typeof r.data === "string") this.polled(r.data);
          if (this.mode === "polling") this.schedule(run, started);
        },
        () => {
          if (!next()) return;
          this.schedule(run, started);
        },
      );
  }

  private schedule(run: number, started: number) {
    if (run !== this.run || this.mode !== "polling") return;
    const wait = Math.max(0, 1000 / this.maxFps() - (this.clock.now() - started));
    this.cancelTimer = this.clock.set(() => this.poll(run), wait);
  }

  private polled(data: string) {
    const now = this.clock.now();
    const hash = createHash("sha1").update(data).digest("base64");
    if (hash === this.lastHash) {
      if (now - this.lastChange >= CAPTURE.quietForMs) {
        this.cancelTimer = undefined;
        this.run++;
        this.startScreencast();
      }
      return;
    }
    this.lastHash = hash;
    this.lastChange = now;
    // A polled frame's size is its JPEG's pixels (CSS pixels at DPR 1); a screencast frame's is the metadata's
    // deviceWidth/deviceHeight (CSS pixels of the viewport).
    const size = jpegSize(data) ?? this.latest;
    if (size)
      this.fanOut(
        data,
        size.width,
        size.height,
        frameScale({ kind: "polled", imageWidth: size.width, cssWidth: this.cssWidth }),
      );
  }

  private fanOut(jpeg: string, width: number, height: number, scale: number) {
    const frame: CaptureFrame = { seq: ++this.seq, jpeg, width, height, scale };
    this.latest = frame;
    for (const v of this.viewers) this.deliverTo(v, frame);
  }

  /** Latest frame wins: sent now when nothing is unacked, else kept until the ack. */
  private deliverTo(v: Viewer, frame: CaptureFrame) {
    if (v.unacked !== undefined) {
      v.pending = frame;
      return;
    }
    v.unacked = frame.seq;
    try {
      v.send(frame);
    } catch (err) {
      // Not waiting for an ack that will never come: the next frame is tried.
      v.unacked = undefined;
      v.pending = undefined;
      if (!v.warned) {
        v.warned = true;
        this.log.warn({ err }, "browser capture viewer send failed");
      }
    }
  }

  private failed(method: string, err: unknown) {
    if (this.closed) return;
    this.log.warn(
      { method, err: err instanceof Error ? err.message : String(err) },
      "browser capture command failed",
    );
  }
}
