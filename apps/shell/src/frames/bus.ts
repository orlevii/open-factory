/**
 * The message bus between the shell and one framed workspace (spec §5.4). A message is that workspace's only when it
 * comes from the workspace's origin AND from its frame's own window, and its envelope parses at the negotiated
 * version. Everything else is dropped silently: a received message is untrusted data, never an error.
 */
import {
  envelopeOf,
  type FrameToShell,
  frameToShellSchema,
  parseEnvelope,
  type ShellToFrame,
} from "@brownie/shared";

/** At most this many accepted messages per rolling second per frame; the rest are dropped. */
const FLOOD_LIMIT = 50;
const FLOOD_WINDOW_MS = 1000;

export type FrameBus = {
  /** True when the event came from this frame (its origin and window), whether or not its message was accepted. */
  handle(e: MessageEvent): boolean;
  /** Posts to this frame, only ever to its own origin. A frame without a window gets nothing. */
  post(m: ShellToFrame): void;
};

export function createFrameBus(opts: {
  origin: string;
  v: number;
  window: () => Window | null;
  onMessage: (m: FrameToShell) => void;
  now?: () => number;
}): FrameBus {
  const now = opts.now ?? Date.now;
  /** When each message accepted in the last second arrived, oldest first. */
  const accepted: number[] = [];

  return {
    handle(e) {
      const win = opts.window();
      if (win === null || e.source !== win || e.origin !== opts.origin) return false;
      const t = now();
      while (accepted.length > 0 && (accepted[0] as number) <= t - FLOOD_WINDOW_MS)
        accepted.shift();
      if (accepted.length >= FLOOD_LIMIT) return true;
      const msg = parseEnvelope(e.data, frameToShellSchema, opts.v);
      if (msg === null) return true;
      accepted.push(t);
      opts.onMessage(msg);
      return true;
    },
    post(m) {
      opts.window()?.postMessage(envelopeOf(opts.v, m), opts.origin);
    },
  };
}

/** The body of the shell's one `window` "message" listener: the first bus whose frame sent the event takes it. */
export function routeMessage(e: MessageEvent, buses: Iterable<FrameBus>): void {
  for (const bus of buses) {
    if (bus.handle(e)) return;
  }
}
