import type { ViewportInput, ViewportPhase, viewportPausingForSchema } from "@open-factory/shared";
import { createContext, type ReactNode, type RefObject, useContext, useMemo, useRef } from "react";
import type { z } from "zod";
import { useViewportSocket } from "./use-viewport-socket";

export type ViewportSource = "connecting" | "live" | "stopped" | "unreachable" | "reconnecting";

export type ViewportState = {
  phase: ViewportPhase;
  you: "viewer" | "driver";
  driver: { ref: string; name: string; since: string } | null;
  idleAt?: string;
  pausingFor?: z.infer<typeof viewportPausingForSchema>;
  graceUntil?: string;
  viewers: { count: number; names: string[] };
  page?: { url: string; title: string };
  source: ViewportSource;
  /** width / height of the last frame (or the remembered one): the only frame fact in React state. */
  aspect: number;
};

export type ViewportActions = {
  takeOver(o?: { stopBackground?: true }): void;
  handBack(note?: string): void;
  keepalive(): void;
  /** Starts over after the socket gave up (source "unreachable"). */
  retry(): void;
  /** Forwards input to the socket only while this window drives. */
  send(i: ViewportInput): void;
};

export type ViewportMeta = {
  frameRef: RefObject<HTMLCanvasElement | null>;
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

/** Owns the viewport socket for one agent (mount it with `key={agent.ref}`). The socket is open while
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
  const { state, actions } = useViewportSocket({
    ref: agent.ref,
    available,
    browserView,
    frameRef,
  });
  const { ref, name } = agent;
  const meta = useMemo<ViewportMeta>(() => ({ frameRef, agent: { ref, name } }), [ref, name]);
  const value = useMemo(() => ({ state, actions, meta }), [state, actions, meta]);
  return <ViewportContext.Provider value={value}>{children}</ViewportContext.Provider>;
}
