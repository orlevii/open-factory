import { useViewport } from "./viewport-context";

/** The frame: a canvas the socket draws into. Non-live states replace the image with one plain line. */
export function Frame() {
  const { state, meta } = useViewport();
  const line = {
    live: null,
    connecting: "Connecting…",
    reconnecting: "Reconnecting…",
    stopped: "The browser stopped",
    unreachable: "Can't reach the browser",
  }[state.source];
  return (
    <div style={{ aspectRatio: state.aspect }} className="relative w-full">
      {/* Always mounted, so the first frame has a canvas to land on; hidden while not live. */}
      <canvas
        ref={meta.frameRef}
        role="img"
        hidden={line !== null}
        aria-label={`Live view of ${meta.agent.name || meta.agent.ref}'s browser${state.page?.title ? `: ${state.page.title}` : ""}`}
        className="size-full object-contain"
      />
      {line !== null && (
        <p className="absolute inset-0 grid place-items-center text-sm text-muted-foreground">
          {line}
        </p>
      )}
    </div>
  );
}
