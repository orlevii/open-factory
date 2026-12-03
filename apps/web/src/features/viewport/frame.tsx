import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { visibleControls } from "@/components/untrusted-text";
import { DesktopInput, keysHintId } from "./desktop-input";
import { useKeyboardFit } from "./keyboard-fit";
import { TouchInput } from "./touch-input";
import { agentName, useViewport } from "./viewport-context";

/** How much of the page title the frame's accessible name carries. */
const LABEL_TITLE_MAX = 120;

/** The page title as part of an accessible name: the agent's text, so controls show as tokens and it is
 *  cut at the end. */
export function labelTitle(title: string): string {
  const t = visibleControls(title).replace(/\s+/g, " ").trim();
  return t.length > LABEL_TITLE_MAX ? `${t.slice(0, LABEL_TITLE_MAX - 1)}…` : t;
}

/** The spinner beside "Connecting…" waits this long, so a quick connection never flashes one (spec §8.2). */
const SPINNER_AFTER_MS = 200;

/** "Connecting…", with a spinner once it has taken 200 ms. Mounted only while connecting, so each
 *  connection starts its own wait. */
function Connecting() {
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    const t = setTimeout(() => setSlow(true), SPINNER_AFTER_MS);
    return () => clearTimeout(t);
  }, []);
  return (
    <p data-connecting="" className="inline-flex items-center gap-2">
      {slow && <Spinner size="text" />}
      Connecting…
    </p>
  );
}

/** Whether the frame is where this window's keys go: while it drives, and in its grace (the drive is
 *  still its own). Otherwise the frame is out of the tab order. */
export const holdsKeys = (s: { you: string; phase: string }): boolean =>
  s.you === "driver" && (s.phase === "driving" || s.phase === "grace");

/** The frame: a canvas the socket draws into. Non-live states replace the image with a line in the same
 *  box, never a frozen frame: the state in ink, then a muted hint; a stopped or unreachable browser offers
 *  Retry. A hibernated agent's doesn't: watching never starts its container, so a Retry would only say the
 *  same, and its next registration (on its next wake) reconnects this view by itself. */
export function Frame() {
  const { state, actions, meta } = useViewport();
  const name = agentName(meta.agent);
  const line = {
    live: null,
    connecting: "Connecting…",
    reconnecting: "Reconnecting…",
    stopped: "The browser stopped",
    unreachable: "Can't reach the browser",
    hibernated: `${name} is hibernated; its browser stopped with it.`,
  }[state.source];
  const gone = state.source === "stopped" || state.source === "unreachable";
  // The muted second line: what brings the browser back (none while it is only connecting).
  const driver = state.you === "driver";
  const hint = gone
    ? driver
      ? `Hand back so ${name} can reopen it`
      : `It comes back when ${name} opens its browser again`
    : state.source === "hibernated"
      ? driver
        ? `Hand back so ${name} can reopen it when it wakes up`
        : `It comes back when ${name} wakes up`
      : null;
  const title = state.page?.title ? labelTitle(state.page.title) : "";
  const driving = state.you === "driver" && state.phase === "driving";
  const keys = holdsKeys(state);
  // The focus ring says keys go to the browser: only while there is one (signal is for what's live).
  const ring = keys && state.source === "live";
  // With the phone keyboard up the box fits what the screen still shows, keeping its aspect (so zoom and pan
  // map as before): narrower, centred, never taller than the room above the keyboard.
  const fit = useKeyboardFit(meta.boxRef, meta.keyboardRef);
  // The frame takes focus (tabindex 0, a click, a granted takeover) while this window drives, or in its
  // grace; its focus ring is the only "keys go here" cue. While this window drives it is the remote
  // browser; otherwise a named group, out of the tab order with no ring (the strip moves its focus to the
  // strip's action when the drive ends). Either way `data-remote-frame` keeps the app's single-key
  // shortcuts off while it has focus (amendment D).
  return (
    // biome-ignore lint/a11y/useAriaPropsSupportedByRole: aria-roledescription is global; set only as "application".
    <div
      ref={meta.boxRef}
      tabIndex={ring ? 0 : -1}
      role={driving ? "application" : "group"}
      aria-roledescription={driving ? "remote browser" : undefined}
      aria-describedby={driving ? keysHintId(meta.agent.ref) : undefined}
      data-remote-frame=""
      aria-label={`${name}'s browser`}
      data-keyboard-fit={fit ?? undefined}
      style={{
        aspectRatio: state.aspect,
        ...(fit && { width: `min(100%, calc(${fit} * ${state.aspect}))`, marginInline: "auto" }),
      }}
      // The ring needs `outline-solid`: `outline-none` also sets the style variable `outline-2` reads.
      // Zoomed, the canvas is scaled inside the box, which clips it. While driving, a touch on the frame is
      // the remote page's, never the app's scroll or zoom (amendment E).
      className={`relative w-full overflow-hidden outline-none ${ring ? "focus:outline-solid focus:outline-2 focus:-outline-offset-2 focus:outline-ring" : ""} ${driving ? "touch-none select-none [-webkit-touch-callout:none]" : ""}`}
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
          {state.source === "connecting" ? (
            <Connecting />
          ) : (
            <p role="status" className={hint ? "text-foreground" : undefined}>
              {line}
            </p>
          )}
          {hint && <p className="text-muted-foreground">{hint}</p>}
          {gone && (
            <Button variant="ghost" onClick={actions.retry}>
              Retry
            </Button>
          )}
        </div>
      )}
    </div>
  );
}
