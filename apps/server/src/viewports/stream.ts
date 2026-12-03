import net from "node:net";
import type { Duplex } from "node:stream";
import { WebSocket } from "ws";

export type ViewportTarget = { runtime: "local" } | { runtime: "docker"; containerId: string };

/** The agent's stream port cannot be reached. The message never carries ports, hosts or container ids. */
export class ViewportUnreachableError extends Error {
  readonly code = "viewport_unreachable";
  constructor(message = "The agent browser stream is unreachable") {
    super(message);
    this.name = "ViewportUnreachableError";
  }
}

const CONNECT_TIMEOUT_MS = 3000;
/**
 * The largest upstream message the relay reads (a frame's JPEG is far below it). The agent is untrusted at this
 * boundary: a bigger message fails the upstream (ws closes it with 1009), and the viewer is told the source is gone.
 */
export const UPSTREAM_MAX_PAYLOAD = 8 * 1024 * 1024;

const openLocal = (port: number): Promise<Duplex> =>
  new Promise((resolve, reject) => {
    const socket = net.createConnection({ host: "127.0.0.1", port });
    const fail = () => {
      socket.destroy();
      reject(new ViewportUnreachableError());
    };
    socket.setTimeout(CONNECT_TIMEOUT_MS, fail);
    socket.once("error", fail);
    socket.once("connect", () => {
      socket.setTimeout(0);
      socket.removeListener("error", fail);
      resolve(socket);
    });
  });

/**
 * Viewport spec §4.4: one function for local and Docker agents (D13).
 * The 5 s "status within" rule is a session-layer concern, not handled here.
 */
export const openViewportStream = async (target: ViewportTarget, port: number): Promise<Duplex> => {
  if (target.runtime === "local") return openLocal(port);
  // Docker support arrives in a later PR.
  throw new ViewportUnreachableError();
};

/**
 * ws client over an already-open stream. Sends NO Origin header (spec §3.2):
 * agent-browser rejects browser-style origins, so none is set here.
 */
export const connectUpstream = (stream: Duplex, port: number, path: string): WebSocket =>
  new WebSocket(`ws://127.0.0.1:${port}${path}`, {
    createConnection: () => stream as net.Socket,
    perMessageDeflate: false,
    maxPayload: UPSTREAM_MAX_PAYLOAD,
  });
