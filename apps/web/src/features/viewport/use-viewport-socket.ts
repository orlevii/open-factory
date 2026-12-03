import {
  type ViewportInput,
  type ViewportServerMessage,
  viewportServerMessageSchema,
} from "@open-factory/shared";
import { type RefObject, useEffect, useMemo, useRef, useState } from "react";
import { isMobileNow } from "@/hooks/use-mobile";
import type { ViewportActions, ViewportState } from "./viewport-context";

/** Reconnect backoff after an unexpected close: 500 ms doubling, capped at 15 s, no jitter (one socket
 *  per window, so there is no herd to spread). The attempt count resets on the first server message. */
export const RECONNECT_BASE_MS = 500;
export const RECONNECT_MAX_MS = 15_000;
const DEFAULT_ASPECT = 16 / 10;
const DESKTOP_FPS = 10;
const MOBILE_FPS = 5;

const aspectKey = (ref: string) => `viewport-aspect:${ref}`;
function readAspect(ref: string): number {
  try {
    const n = Number(sessionStorage.getItem(aspectKey(ref)));
    return Number.isFinite(n) && n > 0 ? n : DEFAULT_ASPECT;
  } catch {
    return DEFAULT_ASPECT;
  }
}
function writeAspect(ref: string, aspect: number) {
  try {
    sessionStorage.setItem(aspectKey(ref), String(aspect));
  } catch {}
}

function base64ToBytes(b64: string): Uint8Array<ArrayBuffer> {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

const url = (ref: string) =>
  `${location.protocol === "https:" ? "wss" : "ws"}://${location.host}/api/agents/${encodeURIComponent(ref)}/viewport?maxFps=${
    isMobileNow() ? MOBILE_FPS : DESKTOP_FPS
  }`;

/** The one write each server message may make; nothing here is logged or persisted. */
function apply(prev: ViewportState, m: ViewportServerMessage): ViewportState {
  switch (m.type) {
    case "control":
      return {
        ...prev,
        phase: m.phase,
        you: m.you,
        driver: m.driver,
        idleAt: m.idleAt,
        pausingFor: m.pausingFor,
        graceUntil: m.graceUntil,
        viewers: m.viewers ?? { count: 0, names: [] },
      };
    case "page":
      return { ...prev, page: { url: m.url, title: m.title } };
    default:
      return prev;
  }
}

export function useViewportSocket(o: {
  ref: string;
  available: boolean;
  browserView: boolean;
  frameRef: RefObject<HTMLCanvasElement | null>;
}): { state: ViewportState; actions: ViewportActions } {
  const { ref, available, browserView, frameRef } = o;
  const [state, setState] = useState<ViewportState>(() => ({
    phase: "watching",
    you: "viewer",
    driver: null,
    viewers: { count: 0, names: [] },
    source: "connecting",
    aspect: readAspect(ref),
  }));
  const [hidden, setHidden] = useState(() => document.hidden);
  useEffect(() => {
    const on = () => setHidden(document.hidden);
    document.addEventListener("visibilitychange", on);
    return () => document.removeEventListener("visibilitychange", on);
  }, []);

  const driving = state.you === "driver";
  const wantOpen = available && (driving || (browserView && !hidden));

  const wsRef = useRef<WebSocket | null>(null);
  const youRef = useRef(state.you);
  youRef.current = state.you;
  const aspectRef = useRef(state.aspect);
  aspectRef.current = state.aspect;
  /** Whether a frame has arrived on this page of the viewer's life: tells "stopped" from "unreachable". */
  const hadFrame = useRef(false);

  useEffect(() => {
    if (!wantOpen) return;
    let closed = false;
    let ended = false;
    let attempt = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let chain: Promise<void> = Promise.resolve();
    let live = false;
    let ws: WebSocket | null = null;

    const markLive = () => {
      if (live) return;
      live = true;
      setState((s) => (s.source === "live" ? s : { ...s, source: "live" }));
    };

    const draw = async (
      m: Extract<ViewportServerMessage, { type: "frame" }>,
      socket: WebSocket,
    ) => {
      hadFrame.current = true;
      markLive();
      const aspect = m.width / m.height;
      if (aspect !== aspectRef.current) {
        aspectRef.current = aspect;
        writeAspect(ref, aspect);
        setState((s) => (s.aspect === aspect ? s : { ...s, aspect }));
      }
      let bitmap: ImageBitmap | undefined;
      try {
        bitmap = await createImageBitmap(new Blob([base64ToBytes(m.jpeg)], { type: "image/jpeg" }));
      } catch {
        // A frame that doesn't decode is skipped, but still acked so the server keeps sending.
      }
      if (closed) return bitmap?.close();
      await new Promise<void>((done) => {
        requestAnimationFrame(() => {
          const canvas = frameRef.current;
          if (bitmap && canvas) {
            if (canvas.width !== m.width) canvas.width = m.width;
            if (canvas.height !== m.height) canvas.height = m.height;
            canvas.getContext("2d")?.drawImage(bitmap, 0, 0);
          }
          bitmap?.close();
          done();
        });
      });
      if (!closed && socket.readyState === 1)
        socket.send(JSON.stringify({ type: "ack", seq: m.seq }));
    };

    const onMessage = (socket: WebSocket, data: unknown) => {
      let raw: unknown;
      try {
        raw = JSON.parse(String(data));
      } catch {
        return;
      }
      const parsed = viewportServerMessageSchema.safeParse(raw);
      if (!parsed.success) return;
      const m = parsed.data;
      attempt = 0;
      if (m.type === "frame") {
        chain = chain.then(() => draw(m, socket));
        return;
      }
      if (m.type === "source") {
        live = m.connected;
        const source = m.connected ? "live" : hadFrame.current ? "stopped" : "unreachable";
        setState((s) => (s.source === source ? s : { ...s, source }));
        return;
      }
      if (m.type === "handed_back" && m.reason === "agent_ended") ended = true;
      setState((s) => apply(s, m));
    };

    const connect = () => {
      const socket = new WebSocket(url(ref));
      ws = socket;
      wsRef.current = socket;
      socket.onmessage = (e) => onMessage(socket, e.data);
      socket.onclose = (e) => {
        if (closed || ws !== socket) return;
        wsRef.current = null;
        live = false;
        // 1008 is a refused upgrade and "agent ended" the agent's end: neither comes back by retrying.
        if (ended || e.code === 1008 || (e.code === 1000 && e.reason === "agent ended")) return;
        setState((s) => (s.source === "reconnecting" ? s : { ...s, source: "reconnecting" }));
        const delay = Math.min(RECONNECT_MAX_MS, RECONNECT_BASE_MS * 2 ** attempt++);
        timer = setTimeout(connect, delay);
      };
    };

    hadFrame.current = false;
    setState((s) => (s.source === "connecting" ? s : { ...s, source: "connecting" }));
    connect();
    return () => {
      closed = true;
      clearTimeout(timer);
      ws?.close();
      if (wsRef.current === ws) wsRef.current = null;
    };
  }, [wantOpen, ref, frameRef]);

  const actions = useMemo<ViewportActions>(() => {
    const post = (m: object) => {
      const ws = wsRef.current;
      if (ws?.readyState === 1) ws.send(JSON.stringify(m));
    };
    return {
      takeOver: (opt) =>
        post({ type: "take_over", ...(opt?.stopBackground && { stopBackground: true }) }),
      handBack: (note) => post({ type: "hand_back", ...(note !== undefined && { note }) }),
      keepalive: () => post({ type: "keepalive" }),
      send: (i: ViewportInput) => {
        if (youRef.current === "driver") post(i);
      },
    };
  }, []);

  return { state, actions };
}
