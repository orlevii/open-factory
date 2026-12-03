import net from "node:net";
import type { Duplex } from "node:stream";
import { WebSocket } from "ws";
import type { DockerClient, ExecStream } from "../runtime/docker/client.ts";
import { LABEL_AGENT_ID } from "../runtime/docker/containers.ts";
import { bridgeDuplex, VIEWPORT_BRIDGE } from "./bridge.ts";

export type ViewportTarget =
  | { runtime: "local" }
  | {
      runtime: "docker";
      docker: Pick<DockerClient, "findContainer" | "execStream">;
      /** The agent's container name (`containerName(ref)`). */
      container: string;
      /** The agent's id: a container under its name with another id label (or none) is never exec'd into. */
      agentId: string;
      /** The bridge wrote to stderr: told once per stream, never with what it wrote. */
      onStderr?: () => void;
    };

/** The agent's stream port cannot be reached. The message never carries ports, hosts or container ids. */
export class ViewportUnreachableError extends Error {
  readonly code = "viewport_unreachable";
  constructor(message = "The agent browser stream is unreachable") {
    super(message);
    this.name = "ViewportUnreachableError";
  }
}

/** A Docker agent with no running container (hibernated or stopped): watching never starts one (spec §4.4). */
export class ViewportHibernatedError extends Error {
  readonly code = "viewport_hibernated";
  constructor() {
    super("The agent's container isn't running");
    this.name = "ViewportHibernatedError";
  }
}

const CONNECT_TIMEOUT_MS = 3000;
/** The port is the agent's: only an integer port goes anywhere (the bridge's argv included). */
const isPort = (p: unknown): p is number =>
  typeof p === "number" && Number.isInteger(p) && p >= 1 && p <= 65535;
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

const statusOf = (err: unknown) => (err as { statusCode?: number } | null)?.statusCode;

/**
 * A Docker agent: `node -e VIEWPORT_BRIDGE <port>` exec'd in its container as `agent`, reaching the container's own
 * loopback. Only a running container is exec'd into; none (or a stopped one) is hibernated, and nothing is started.
 */
const openDockerUnbounded = async (
  t: Extract<ViewportTarget, { runtime: "docker" }>,
  port: number,
): Promise<Duplex> => {
  let info: Awaited<ReturnType<DockerClient["findContainer"]>>;
  try {
    info = await t.docker.findContainer(t.container);
  } catch {
    throw new ViewportUnreachableError();
  }
  // Someone else's container under the agent's name: the agent's own can't start while it's there (ContainerManager
  // refuses), so its browser can't be reached; unreachable, not hibernated, since a wake won't bring it back.
  if (info && info.labels[LABEL_AGENT_ID] !== t.agentId) throw new ViewportUnreachableError();
  if (!info?.running) throw new ViewportHibernatedError();
  let exec: ExecStream;
  try {
    exec = await t.docker.execStream(info.id, {
      cmd: ["node", "-e", VIEWPORT_BRIDGE, String(port)],
      user: "agent",
      workdir: "/",
      env: [],
    });
  } catch (err) {
    // 409: it stopped between the check and the exec.
    if (statusOf(err) === 409) throw new ViewportHibernatedError();
    throw new ViewportUnreachableError();
  }
  return bridgeDuplex(exec, t.onStderr ?? (() => {}));
};

/**
 * The Docker open within `CONNECT_TIMEOUT_MS`, as the local one: a daemon that doesn't answer is unreachable. A stream
 * that arrives after that is destroyed (its stdin ends, so the bridge's socket ends before any upgrade).
 */
const openDocker = async (
  t: Extract<ViewportTarget, { runtime: "docker" }>,
  port: number,
): Promise<Duplex> => {
  const open = openDockerUnbounded(t, port);
  let timer: NodeJS.Timeout | undefined;
  const bound = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      open.then(
        (late) => late.destroy(),
        () => {},
      );
      reject(new ViewportUnreachableError());
    }, CONNECT_TIMEOUT_MS);
  });
  try {
    return await Promise.race([open, bound]);
  } finally {
    clearTimeout(timer);
  }
};

/**
 * Viewport spec §4.4: one function for local and Docker agents (D13).
 * The 5 s "status within" rule is a session-layer concern, not handled here.
 */
export const openViewportStream = async (target: ViewportTarget, port: number): Promise<Duplex> => {
  if (!isPort(port)) throw new ViewportUnreachableError();
  return target.runtime === "local" ? openLocal(port) : openDocker(target, port);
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
