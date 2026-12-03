import type {
  HandbackReason,
  ViewportInput,
  ViewportPhase,
  viewportPausingForSchema,
} from "@open-factory/shared";
import { useQuery } from "@tanstack/react-query";
import { createContext, type ReactNode, type RefObject, useContext, useMemo, useRef } from "react";
import type { z } from "zod";
import { sessionQueryOptions } from "@/lib/session";
import { useViewportSocket } from "./use-viewport-socket";
import { useZoomState, type Zoom } from "./use-zoom";

export type ViewportSource = "connecting" | "live" | "stopped" | "unreachable" | "reconnecting";

/** A task the server named in a refusal: never its command. */
export type RefusedTask = { taskId: string; kind: string; description: string };

/** What a strip notice says, before the hook stamps it with `id` and `at`. */
export type NoticeBody =
  // Someone else got the browser first: `holder` is the driver of the latest control, when known.
  | { kind: "driver_present"; holder: string | null }
  // A Stop and take over's tasks didn't stop within 10 s: the server's list (may be empty).
  | { kind: "stop_failed"; tasks: RefusedTask[] }
  // The takeover was refused because the agent ended (archived, terminated or gone).
  | { kind: "agent_ended" }
  // The relay dropped this window's input or hand-back: it isn't the driver, or the agent isn't paused yet.
  | { kind: "not_driver" }
  | { kind: "pausing" }
  // The server couldn't hand the browser back: this window still drives and can try again.
  | { kind: "hand_back_failed" }
  // This window drove and the same person took the drive to another window ("Drive here").
  | { kind: "moved" }
  // This window's paste was longer than the cap: only its first `PASTE_MAX` characters went.
  | { kind: "paste_truncated" }
  // The drive ended; `driver` is who drove (from the control before it), for "your" vs "their".
  | {
      kind: "handed_back";
      reason: Exclude<HandbackReason, "cancelled">;
      driver: { ref: string; name: string } | null;
    };

/**
 * A transient line the strip shows inline (never a toast): a refusal or a race, a moved drive, or a
 * hand-back and why. `at` is when it arrived (ISO); `id` tells two equal notices apart. The hook clears it
 * after `noticeMs(notice)`.
 */
export type ViewportNotice = NoticeBody & { id: number; at: string };

/**
 * A take over refused with `background_work`: the agent has background tasks a plain Take over would wait
 * on. It's not a strip line; Task 2.8's Stop confirm reads it (and `actions.takeOver({stopBackground:
 * true})` or `actions.dismissRefusal()` clears it).
 */
export type BackgroundRefusal = { tasks: RefusedTask[]; at: string };

export type ViewportState = {
  phase: ViewportPhase;
  you: "viewer" | "driver";
  driver: { ref: string; name: string; since: string } | null;
  idleAt?: string;
  pausingFor?: z.infer<typeof viewportPausingForSchema>;
  /** The server says a Stop and take over is stopping the agent's background work (while pausing). */
  stopping?: boolean;
  graceUntil?: string;
  /** This window's clock minus the server's (ms), from the last control's `now`: the server's times (`since`,
   *  `idleAt`, `graceUntil`) are read through `onLocalClock`, so a wrong client clock never moves a countdown. */
  skew?: number;
  viewers: { count: number; names: string[] };
  page?: { url: string; title: string };
  source: ViewportSource;
  /** width / height of the last frame (or the remembered one): the only frame fact in React state. */
  aspect: number;
  /** This window drove and its own socket is down (the raw `you` before the mask): the server's grace. */
  wasDriving: boolean;
  /** The strip's transient line, if any. */
  notice?: ViewportNotice;
  /** The latest `refused{background_work}`, for the Stop confirm (Task 2.8). */
  backgroundRefusal?: BackgroundRefusal;
};

/** The agent as the view names it in prose: its display name, else its ref. */
export const agentName = (agent: { ref: string; name: string }) => agent.name || agent.ref;

const toSelfRef = (s: { user: { ref: string } } | null) => s?.user.ref;
/** The signed-in person's ref, to tell "you" from someone else. */
export const useSelfRef = (): string | undefined =>
  useQuery({ ...sessionQueryOptions, select: toSelfRef }).data;

/** A server clock time (ISO) on this window's clock. */
export const onLocalClock = (iso: string, skew: number | undefined): string =>
  skew ? new Date(Date.parse(iso) + skew).toISOString() : iso;

export type ViewportActions = {
  takeOver(o?: { stopBackground?: true }): void;
  handBack(note?: string): void;
  keepalive(): void;
  /** Starts over after the socket gave up (source "unreachable"). */
  retry(): void;
  /** Forwards input to the socket only while this window drives. */
  send(i: ViewportInput): void;
  /** Drops the pending `background_work` refusal (the Stop confirm was dismissed). */
  dismissRefusal(): void;
  /** Shows a line of this window's own making in the strip's notice (a cut paste). */
  notify(n: NoticeBody): void;
};

export type ViewportMeta = {
  frameRef: RefObject<HTMLCanvasElement | null>;
  /** The frame's box: focusable, it takes focus when the strip's own control goes away (Hand back). */
  boxRef: RefObject<HTMLDivElement | null>;
  /** The phone keyboard's hidden field in the frame (while driving): the Keyboard toggle focuses it. */
  keyboardRef: RefObject<HTMLInputElement | null>;
  agent: { ref: string; name: string };
};

export type ViewportContextValue = {
  state: ViewportState;
  actions: ViewportActions;
  meta: ViewportMeta;
};

const ViewportContext = createContext<ViewportContextValue | null>(null);

export function useViewport(): ViewportContextValue {
  const v = useContext(ViewportContext);
  if (!v) throw new Error("Viewport parts must be inside a Viewport.Provider");
  return v;
}

const ZoomContext = createContext<Zoom | null>(null);

/** The frame's local phone zoom (`useZoomState`), one per provider: the strip's Zoom toggle and the
 *  frame's touches share it. Its own context, so a zoom re-renders only the parts that read it. */
export function useZoom(): Zoom {
  const z = useContext(ZoomContext);
  if (!z) throw new Error("Viewport parts must be inside a Viewport.Provider");
  return z;
}

/** The viewport when inside a provider, else null: for parts that live outside the Browser view (the
 *  header's live line) and also render where no agent layout is mounted. */
export function useViewportOptional(): ViewportContextValue | null {
  return useContext(ViewportContext);
}

/** Owns the viewport socket for the agent `agent.ref`, following it without a remount (the agent layout
 *  it wraps, Agent details' sheet included, stays mounted across agents). The socket is open while
 *  the Browser view is shown, or while this window drives, so a driver can read Chat and keep the drive.
 *  Frames never enter state: they are drawn straight into `meta.frameRef`. */
export function ViewportProvider({
  agent,
  available,
  browserView,
  children,
}: {
  agent: { ref: string; name: string };
  /** The agent shares a browser (live.viewport), so there is something to open. */
  available: boolean;
  /** The Browser view is the current route. */
  browserView: boolean;
  children: ReactNode;
}) {
  const frameRef = useRef<HTMLCanvasElement | null>(null);
  const boxRef = useRef<HTMLDivElement | null>(null);
  const keyboardRef = useRef<HTMLInputElement | null>(null);
  const { state, actions } = useViewportSocket({
    ref: agent.ref,
    available,
    browserView,
    frameRef,
  });
  const { ref, name } = agent;
  const meta = useMemo<ViewportMeta>(
    () => ({ frameRef, boxRef, keyboardRef, agent: { ref, name } }),
    [ref, name],
  );
  const value = useMemo(() => ({ state, actions, meta }), [state, actions, meta]);
  const zoom = useZoomState(boxRef, frameRef, agent.ref);
  return (
    <ViewportContext.Provider value={value}>
      <ZoomContext.Provider value={zoom}>{children}</ZoomContext.Provider>
    </ViewportContext.Provider>
  );
}
