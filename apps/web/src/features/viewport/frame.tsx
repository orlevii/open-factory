import { visibleControls } from "@/components/untrusted-text";
import { useMedia } from "@/lib/breakpoints";
import { DesktopInput, keysHintId } from "./desktop-input";
import { FrameState } from "./frame-states";
import { useKeyboardFit } from "./keyboard-fit";
import { TouchInput } from "./touch-input";
import { activeTab, agentName, isLive, useViewport } from "./viewport-context";

/** How much of the page title the frame's accessible name carries. */
const LABEL_TITLE_MAX = 120;

/** The page title as part of an accessible name: the agent's text, so controls show as tokens and it is
 *  cut at the end. */
export function labelTitle(title: string): string {
  const t = visibleControls(title).replace(/\s+/g, " ").trim();
  return t.length > LABEL_TITLE_MAX ? `${t.slice(0, LABEL_TITLE_MAX - 1)}…` : t;
}

const RING = "focus:outline-solid focus:outline-2 focus:-outline-offset-2 focus:outline-ring";
const RING_WITHIN =
  "focus-within:outline-solid focus-within:outline-2 focus-within:-outline-offset-2 focus-within:outline-ring";

/** Whether the frame is where this window's keys go: while it drives, and in its grace (the drive is
 *  still its own). Otherwise the frame is out of the tab order. */
export const holdsKeys = (s: { you: string; phase: string }): boolean =>
  s.you === "driver" && (s.phase === "driving" || s.phase === "grace");

/** The frame: a canvas the socket draws into. With no live browser the image is replaced by its state's
 *  line in the same box (`FrameState`, browser spec §8.3), never a frozen frame. */
export function Frame() {
  const { state, meta } = useViewport();
  const name = agentName(meta.agent);
  const live = isLive(state) && !state.gaveUp;
  const tab = live ? activeTab(state) : undefined;
  const title = tab?.title ? labelTitle(tab.title) : "";
  const driving = state.you === "driver" && state.phase === "driving";
  const keys = holdsKeys(state);
  // The focus ring says keys go to the browser: only while there is one (signal is for what's live).
  const ring = keys && live;
  // With a fine pointer the box's focus is held by its paste sink, so the ring follows `focus-within`
  // (browser spec §8.5, A9). On a touch screen it stays the box's own: the phone keyboard's field inside
  // it holds focus for the whole drive, and the ring would never go.
  const fine = !useMedia("(pointer: coarse)");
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
      className={`relative w-full overflow-hidden outline-none ${ring ? (fine ? RING_WITHIN : RING) : ""} ${driving ? "touch-none select-none [-webkit-touch-callout:none]" : ""}`}
    >
      <DesktopInput />
      <TouchInput />
      {/* Always mounted, so the first frame has a canvas to land on; hidden while not live. */}
      <canvas
        ref={meta.frameRef}
        role="img"
        hidden={!live}
        aria-label={`Live view of ${name}'s browser${title ? `: ${title}` : ""}`}
        className="size-full object-contain outline outline-1 outline-border"
      />
      <FrameState />
    </div>
  );
}
