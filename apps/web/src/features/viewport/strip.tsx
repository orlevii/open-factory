import { useCallback, useEffect, useRef, useState } from "react";
import { useSelfRef } from "@/lib/session";
import { holdsKeys } from "./frame";
import { StripHandBack } from "./hand-back-form";
import { StopConfirm, type StopFrom, useLiveTasks } from "./stop-confirm";
import { StripNotice } from "./strip-notice";
import {
  StripDriveHere,
  StripDriving,
  StripGrace,
  StripOtherDriver,
  StripOtherPausing,
  StripOtherStarting,
  StripPausing,
  StripStarting,
  StripWatching,
} from "./strip-states";
import {
  agentName,
  isLive,
  onLocalClock,
  useViewport,
  type ViewportState,
} from "./viewport-context";

/** The one state the strip shows; each is its own component (explicit variants, no boolean props). */
export type StripVariant =
  | { kind: "watching" }
  | { kind: "other-driver"; driver: NonNullable<ViewportState["driver"]> }
  | {
      kind: "other-pausing";
      driver: NonNullable<ViewportState["driver"]>;
      pausingFor: ViewportState["pausingFor"];
    }
  | { kind: "other-starting"; driver: NonNullable<ViewportState["driver"]> }
  | { kind: "drive-here" }
  | { kind: "starting"; since?: string }
  | { kind: "pausing"; since: string }
  | { kind: "driving" }
  | { kind: "grace"; holder: "you" | { name: string }; until?: string }
  | { kind: "hand-back" };

/** A takeover is starting the browser (browser spec §8.3), in the pausing state's slot: the server says
 *  `starting`, or the takeover is pausing on a browser that isn't up (the server starts it, and says so
 *  next). */
const startingBrowser = (state: Pick<ViewportState, "phase" | "browser">): boolean =>
  state.phase === "pausing" &&
  (state.browser.state === "starting" ||
    state.browser.state === "sleeping" ||
    state.browser.state === "unreachable");

/** This window's drive is waiting on the browser's start, whatever its phase: a hibernated agent's
 *  takeover goes straight to `driving` while the browser starts (as does the driver's Retry). The server
 *  turns a hand_back then into a cancel and drops its note, so the strip offers Cancel, never the note. */
const drivingStart = (state: Pick<ViewportState, "phase" | "browser">): boolean =>
  state.browser.state === "starting" || startingBrowser(state);

/** Picks the strip's state from `phase`, `you`, `wasDriving`, who `driver` is (`selfRef`: the signed-in
 *  person) and whether the browser is starting for the takeover. */
export function stripVariant(
  state: Pick<
    ViewportState,
    "phase" | "you" | "driver" | "graceUntil" | "pausingFor" | "wasDriving" | "skew" | "browser"
  >,
  selfRef: string | undefined,
  handingBack: boolean,
): StripVariant {
  const { phase, you, skew } = state;
  // The server's times, on this window's clock: the elapsed times and the grace's clock time never trust it.
  const driver = state.driver && { ...state.driver, since: onLocalClock(state.driver.since, skew) };
  const graceUntil = state.graceUntil && onLocalClock(state.graceUntil, skew);
  // This window drove and its own socket is down: the server holds the drive for it (grace). The clock
  // time is the server's, once it arrives; another window of the same person never lands here.
  if (state.wasDriving)
    return {
      kind: "grace",
      holder: "you",
      until: phase === "grace" ? graceUntil : undefined,
    };
  if (phase === "watching" || !driver) return { kind: "watching" };
  if (you === "driver") {
    // The start's own time, else the takeover's (before the server's `starting` arrives).
    if (drivingStart(state))
      return { kind: "starting", since: state.browser.since ?? driver.since };
    if (phase === "pausing") return { kind: "pausing", since: driver.since };
    return handingBack ? { kind: "hand-back" } : { kind: "driving" };
  }
  if (driver.ref === selfRef) return { kind: "drive-here" };
  if (phase === "grace") return { kind: "grace", holder: driver, until: graceUntil };
  if (startingBrowser(state)) return { kind: "other-starting", driver };
  if (phase === "pausing") return { kind: "other-pausing", driver, pausingFor: state.pausingFor };
  return { kind: "other-driver", driver };
}

/** This window confirmed a Stop and take over: `sawPausing` once its takeover was seen pausing, the
 *  notice showing when it was sent (a newer one may be its answer), and when (the clock's start until a
 *  takeover sent from watching has its own `since`). */
type StopAsked = { sawPausing: boolean; noticeId?: number; at: string };

/**
 * The stop-requested latch: it only bridges the gap between this window's confirm and the server's
 * `control{stopping: true}`, which then drives the line for every window. It holds while the takeover it
 * asked for is pausing (or, sent from watching, until it is), and clears once the server says stopping,
 * on any other phase, a `stop_failed` or another answer while not pausing, once the live summary lists
 * no task, or on Cancel.
 */
function nextStopAsked(
  asked: StopAsked | null,
  state: ViewportState,
  liveTasks: number,
): StopAsked | null {
  if (!asked) return null;
  const pausing = state.you === "driver" && state.phase === "pausing";
  const notice = state.notice && state.notice.id !== asked.noticeId ? state.notice : undefined;
  if (liveTasks === 0 || notice?.kind === "stop_failed") return null;
  if (pausing && state.stopping) return null;
  if (pausing) return asked.sawPausing ? asked : { ...asked, sawPausing: true };
  if (asked.sawPausing || state.phase !== "watching" || notice) return null;
  return asked;
}

/**
 * The control strip (design 10, amendment C): one row on the ground with a rule under it, no plate or
 * tint. It shows exactly one state, the primary slot keeping its width across them, and under it the
 * transient notice line (a refusal, a race, a moved drive or a hand-back).
 */
export function Strip() {
  const { state, actions, meta } = useViewport();
  const selfRef = useSelfRef();
  const [handingBack, setHandingBack] = useState(false);
  const [stopFrom, setStopFrom] = useState<StopFrom | null>(null);
  const closeStop = useCallback(() => setStopFrom(null), []);
  const [stopAsked, setStopAsked] = useState<StopAsked | null>(null);
  const liveTasks = useLiveTasks(meta.agent.ref).length;
  const returnFocus = useRef(false);
  const sectionRef = useRef<HTMLElement>(null);
  const driving = state.you === "driver" && state.phase === "driving";
  // The note closes when the drive ends some other way (idle, the factory, another window), or while the
  // browser starts (a hand-back then is a cancel, with no note).
  if (handingBack && (!driving || drivingStart(state))) setHandingBack(false);
  const nextAsked = nextStopAsked(stopAsked, state, liveTasks);
  if (nextAsked !== stopAsked) setStopAsked(nextAsked);
  const noticeId = state.notice?.id;
  const stopConfirmed = useCallback(
    () => setStopAsked({ sawPausing: false, noticeId, at: new Date().toISOString() }),
    [noticeId],
  );
  const plain = stripVariant(state, selfRef, handingBack);
  // Sent from watching: the stop under way shows from the moment the confirm closes, before the server's
  // control, with this window's own clock.
  const variant: StripVariant =
    plain.kind === "watching" && nextAsked ? { kind: "pausing", since: nextAsked.at } : plain;
  const stopping = variant.kind === "pausing" && (state.stopping === true || nextAsked !== null);
  const cancel = useCallback(() => {
    setStopAsked(null);
    actions.handBack();
  }, [actions]);
  // A cancelled note gives focus back to Hand back.
  const handBackRef = useCallback((el: HTMLButtonElement | null) => {
    if (el && returnFocus.current) {
      returnFocus.current = false;
      el.focus();
    }
  }, []);
  const closeNote = useCallback(() => {
    returnFocus.current = true;
    setHandingBack(false);
  }, []);
  // Handed back: Hand back is about to go away with the drive, so focus goes to the frame's box.
  const { boxRef } = meta;
  const noteSent = useCallback(() => {
    returnFocus.current = false;
    setHandingBack(false);
    boxRef.current?.focus();
  }, [boxRef]);
  // The Stop confirm's trigger may be gone when it closes: it closed itself (held, ended, tasks done), or
  // it was confirmed and the stop under way hides Stop and take over… (from watching, the strip shows
  // the stop line at once). Focus goes to the frame while driving, else to the strip's first action:
  // after a confirm that is Cancel (the hidden button's place is no button).
  // The drive ended with focus on the frame, which leaves the tab order: focus goes to the strip's action
  // (Take over), or nowhere rather than a ring that says keys still go to the browser.
  // Likewise when the browser drops while this window drives: no live source, no ring, out of the tab order.
  const keys = holdsKeys(state) && isLive(state);
  useEffect(() => {
    if (keys) return;
    const box = boxRef.current;
    if (!box?.contains(document.activeElement)) return;
    const primary = sectionRef.current?.querySelector<HTMLElement>("[data-strip-primary] button");
    if (primary) primary.focus();
    else box.blur();
  }, [keys, boxRef]);
  const stopClosedFocus = (e: Event) => {
    e.preventDefault();
    const primary = sectionRef.current?.querySelector<HTMLElement>("[data-strip-primary] button");
    (driving ? boxRef.current : (primary ?? boxRef.current))?.focus();
  };
  return (
    <section
      ref={sectionRef}
      aria-label="Browser control"
      className="flex min-h-10 flex-wrap items-center gap-x-3 gap-y-2 border-b border-border py-1.5 pointer-coarse:min-h-12"
    >
      <StripBody
        variant={variant}
        onHandBack={() => setHandingBack(true)}
        onCloseNote={closeNote}
        onNoteSent={noteSent}
        handBackRef={handBackRef}
        onStop={setStopFrom}
        stopping={stopping}
        onCancel={cancel}
      />
      <StopConfirm
        from={stopFrom}
        onClose={closeStop}
        onConfirmed={stopConfirmed}
        onCloseAutoFocus={stopClosedFocus}
      />
      <StripNotice notice={state.notice} agent={agentName(meta.agent)} selfRef={selfRef} />
    </section>
  );
}

function StripBody({
  variant,
  onHandBack,
  onCloseNote,
  onNoteSent,
  handBackRef,
  onStop,
  stopping,
  onCancel,
}: {
  variant: StripVariant;
  /** A Stop and take over is stopping the agent's background work: the server says so, or this window
   *  has just confirmed one. */
  stopping: boolean;
  /** Cancel while pausing: hands back (a cancel) and drops the stop-requested latch. */
  onCancel(): void;
  /** Opens the Stop confirm. */
  onStop(from: StopFrom): void;
  onHandBack(): void;
  onCloseNote(): void;
  onNoteSent(): void;
  handBackRef(el: HTMLButtonElement | null): void;
}) {
  switch (variant.kind) {
    case "watching":
      return <StripWatching onStop={() => onStop("watching")} />;
    case "other-driver":
      return <StripOtherDriver driver={variant.driver} />;
    case "other-pausing":
      return <StripOtherPausing driver={variant.driver} pausingFor={variant.pausingFor} />;
    case "other-starting":
      return <StripOtherStarting driver={variant.driver} />;
    case "drive-here":
      return <StripDriveHere />;
    case "starting":
      return <StripStarting since={variant.since} onCancel={onCancel} />;
    case "pausing":
      return (
        <StripPausing
          since={variant.since}
          stopping={stopping}
          onStop={() => onStop("pausing")}
          onCancel={onCancel}
        />
      );
    case "driving":
      return <StripDriving onHandBack={onHandBack} handBackRef={handBackRef} />;
    case "grace":
      return <StripGrace holder={variant.holder} until={variant.until} />;
    case "hand-back":
      return <StripHandBack onCancel={onCloseNote} onSent={onNoteSent} />;
  }
}
