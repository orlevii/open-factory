import type { ViewportInput } from "@open-factory/shared";

/** Viewport spec §3.1: the server-side adapter for one kind of viewport. */
export interface ViewportSource {
  kind: "agent-browser";
  /** The upstream WebSocket path and query on the stream (fixed per kind). */
  path(opts: { maxFps: number }): string;
  /**
   * Upstream message to zero or more viewport messages (§4.2); anything unknown is dropped. Unused since the built-in
   * browser's view (its `page`/`source` messages left the protocol); removed with bring-your-own in Task 4.5.
   */
  fromUpstream(msg: unknown): unknown[];
  /** A driver's input (already validated) to the upstream message(s). */
  toUpstream(input: ViewportInput): unknown[];
}
