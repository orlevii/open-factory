import { Button } from "@/components/ui/button";
import { visibleControls } from "@/components/untrusted-text";
import { DesktopInput, keysHintId } from "./desktop-input";
import { TouchInput } from "./touch-input";
import { useViewport } from "./viewport-context";

/** How much of the page title the frame's accessible name carries. */
const LABEL_TITLE_MAX = 120;

/** The page title as part of an accessible name: the agent's text, so controls show as tokens and it is
 *  cut at the end. */
export function labelTitle(title: string): string {
  const t = visibleControls(title).replace(/\s+/g, " ").trim();
  return t.length > LABEL_TITLE_MAX ? `${t.slice(0, LABEL_TITLE_MAX - 1)}…` : t;
}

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
  const title = state.page?.title ? labelTitle(state.page.title) : "";
  const driving = state.you === "driver" && state.phase === "driving";
  // The frame takes focus (tabindex 0, a click, a granted takeover); its focus ring is the only "keys go
  // here" cue. While this window drives it is the remote browser; otherwise a named group. Either way
  // `data-remote-frame` keeps the app's single-key shortcuts off while it has focus (amendment D).
  return (
    // biome-ignore lint/a11y/useAriaPropsSupportedByRole: aria-roledescription is global; set only as "application".
    <div
      ref={meta.boxRef}
      tabIndex={0}
      role={driving ? "application" : "group"}
      aria-roledescription={driving ? "remote browser" : undefined}
      aria-describedby={driving ? keysHintId(meta.agent.ref) : undefined}
      data-remote-frame=""
      aria-label={`${name}'s browser`}
      style={{ aspectRatio: state.aspect }}
      // Zoomed, the canvas is scaled inside the box, which clips it. While driving, a touch on the frame is
      // the remote page's, never the app's scroll or zoom (amendment E).
      className={`relative w-full overflow-hidden outline-none focus:outline-2 focus:-outline-offset-2 focus:outline-ring ${driving ? "touch-none select-none [-webkit-touch-callout:none]" : ""}`}
    >
      <DesktopInput />
      <TouchInput />
      {/* Always mounted, so the first frame has a canvas to land on; hidden while not live. */}
      <canvas
        ref={meta.frameRef}
        role="img"
        hidden={line !== null}
        aria-label={`Live view of ${name}'s browser${title ? `: ${title}` : ""}`}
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
