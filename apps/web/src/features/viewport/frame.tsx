import { Button } from "@/components/ui/button";
import { useViewport } from "./viewport-context";

/** The frame: a canvas the socket draws into. Non-live states replace the image with one plain muted
 *  line in the same box, never a frozen frame; a stopped or unreachable browser offers Retry. */
export function Frame() {
  const { state, actions, meta } = useViewport();
  const name = meta.agent.name || meta.agent.ref;
  const line = {
    live: null,
    connecting: "Connecting…",
    reconnecting: "Reconnecting…",
    stopped: "The browser stopped",
    unreachable: "Can't reach the browser",
  }[state.source];
  const gone = state.source === "stopped" || state.source === "unreachable";
  return (
    <div style={{ aspectRatio: state.aspect }} className="relative w-full">
      {/* Always mounted, so the first frame has a canvas to land on; hidden while not live. */}
      <canvas
        ref={meta.frameRef}
        role="img"
        hidden={line !== null}
        aria-label={`Live view of ${name}'s browser${state.page?.title ? `: ${state.page.title}` : ""}`}
        className="size-full object-contain outline outline-1 outline-border"
      />
      {line !== null && (
        <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 p-4 text-center text-sm text-muted-foreground">
          <p>{line}</p>
          {gone && (
            <>
              <p>
                {state.you === "driver"
                  ? `Hand back so ${name} can reopen it`
                  : `It comes back when ${name} opens its browser again`}
              </p>
              <Button variant="ghost" onClick={actions.retry}>
                Retry
              </Button>
            </>
          )}
        </div>
      )}
    </div>
  );
}
