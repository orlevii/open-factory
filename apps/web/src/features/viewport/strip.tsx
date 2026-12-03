import { useQuery } from "@tanstack/react-query";
import { useCallback, useRef, useState } from "react";
import { sessionQueryOptions } from "@/lib/session";
import { StripHandBack } from "./hand-back-form";
import { StopConfirm, type StopFrom } from "./stop-confirm";
import { StripNotice } from "./strip-notice";
import {
  agentName,
  StripDriveHere,
  StripDriving,
  StripGrace,
  StripOtherDriver,
  StripOtherPausing,
  StripPausing,
  StripWatching,
} from "./strip-states";
import { useViewport, type ViewportState } from "./viewport-context";

/** The one state the strip shows; each is its own component (explicit variants, no boolean props). */
export type StripVariant =
  | { kind: "watching" }
  | { kind: "other-driver"; driver: NonNullable<ViewportState["driver"]> }
  | {
      kind: "other-pausing";
      driver: NonNullable<ViewportState["driver"]>;
      pausingFor: ViewportState["pausingFor"];
    }
  | { kind: "drive-here" }
  | { kind: "pausing"; since: string }
  | { kind: "driving" }
  | { kind: "grace"; holder: "you" | { name: string }; until?: string }
  | { kind: "hand-back" };

/** Picks the strip's state from `phase`, `you`, `wasDriving` and who `driver` is (`selfRef`: the
 *  signed-in person). */
export function stripVariant(
  state: Pick<
    ViewportState,
    "phase" | "you" | "driver" | "graceUntil" | "pausingFor" | "wasDriving"
  >,
  selfRef: string | undefined,
  handingBack: boolean,
): StripVariant {
  const { phase, you, driver } = state;
  // This window drove and its own socket is down: the server holds the drive for it (grace). The clock
  // time is the server's, once it arrives; another window of the same person never lands here.
  if (state.wasDriving)
    return {
      kind: "grace",
      holder: "you",
      until: phase === "grace" ? state.graceUntil : undefined,
    };
  if (phase === "watching" || !driver) return { kind: "watching" };
  if (you === "driver") {
    if (phase === "pausing") return { kind: "pausing", since: driver.since };
    return handingBack ? { kind: "hand-back" } : { kind: "driving" };
  }
  if (driver.ref === selfRef) return { kind: "drive-here" };
  if (phase === "grace") return { kind: "grace", holder: driver, until: state.graceUntil };
  if (phase === "pausing") return { kind: "other-pausing", driver, pausingFor: state.pausingFor };
  return { kind: "other-driver", driver };
}

const toSelfRef = (s: { user: { ref: string } } | null) => s?.user.ref;

/**
 * The control strip (design 10, amendment C): one row on the ground with a rule under it, no plate or
 * tint. It shows exactly one state, the primary slot keeping its width across them, and under it the
 * transient notice line (a refusal, a race, a moved drive or a hand-back).
 */
export function Strip() {
  const { state, meta } = useViewport();
  const selfRef = useQuery({ ...sessionQueryOptions, select: toSelfRef }).data;
  const [handingBack, setHandingBack] = useState(false);
  const [stopFrom, setStopFrom] = useState<StopFrom | null>(null);
  const closeStop = useCallback(() => setStopFrom(null), []);
  const returnFocus = useRef(false);
  const driving = state.you === "driver" && state.phase === "driving";
  // The note closes when the drive ends some other way (idle, the factory, another window).
  if (handingBack && !driving) setHandingBack(false);
  const variant = stripVariant(state, selfRef, handingBack);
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
  return (
    <section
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
      />
      <StopConfirm from={stopFrom} onClose={closeStop} />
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
}: {
  variant: StripVariant;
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
    case "drive-here":
      return <StripDriveHere />;
    case "pausing":
      return <StripPausing since={variant.since} onStop={() => onStop("pausing")} />;
    case "driving":
      return <StripDriving onHandBack={onHandBack} handBackRef={handBackRef} />;
    case "grace":
      return <StripGrace holder={variant.holder} until={variant.until} />;
    case "hand-back":
      return <StripHandBack onCancel={onCloseNote} onSent={onNoteSent} />;
  }
}
