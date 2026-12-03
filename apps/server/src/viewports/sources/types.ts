import type { ViewportInput, ViewportServerMessage } from "@open-factory/shared";

/** Viewport spec §3.1: the server-side adapter for one kind of viewport. */
export interface ViewportSource {
  kind: "agent-browser";
  /** The upstream WebSocket path and query on the stream (fixed per kind). */
  path(opts: { maxFps: number }): string;
  /** Upstream message to zero or more factory viewport messages (§4.2); anything unknown is dropped. */
  fromUpstream(msg: unknown): ViewportServerMessage[];
  /** A driver's input (already validated) to the upstream message(s). */
  toUpstream(input: ViewportInput): unknown[];
}
