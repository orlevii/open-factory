import { useQuery } from "@tanstack/react-query";
import { useCallback, useRef, useState } from "react";
import { sessionQueryOptions } from "@/lib/session";
import { StripHandBack } from "./hand-back-form";
import {
  GRACE_MS,
  StripDriveHere,
  StripDriving,
  StripGrace,
  StripOtherDriver,
  StripPausing,
  StripWatching,
} from "./strip-states";
import { useViewport, type ViewportState } from "./viewport-context";

/** The one state the strip shows; each is its own component (explicit variants, no boolean props). */
export type StripVariant =
  | { kind: "watching" }
  | { kind: "other-driver"; driver: NonNullable<ViewportState["driver"]> }
  | { kind: "drive-here" }
  | { kind: "pausing"; since: string }
  | { kind: "driving" }
  | { kind: "grace"; holder: "you" | { name: string }; until?: string }
  | { kind: "hand-back" };

/** Picks the strip's state from `phase`, `you` and who `driver` is (`selfRef`: the signed-in person). */
export function stripVariant(
  state: Pick<ViewportState, "phase" | "you" | "driver" | "graceUntil" | "source">,
  selfRef: string | undefined,
  handingBack: boolean,
): StripVariant {
  const { phase, you, driver } = state;
  if (phase === "watching" || !driver) return { kind: "watching" };
  if (you === "driver") {
    if (phase === "pausing") return { kind: "pausing", since: driver.since };
    if (phase === "grace") return { kind: "grace", holder: "you", until: state.graceUntil };
    return handingBack ? { kind: "hand-back" } : { kind: "driving" };
  }
  if (driver.ref === selfRef) {
    // This person's drive while this window's own socket is down: the drive is theirs until the grace ends.
    if (state.source === "reconnecting" && phase !== "pausing")
      return { kind: "grace", holder: "you" };
    return { kind: "drive-here" };
  }
  if (phase === "grace") return { kind: "grace", holder: driver, until: state.graceUntil };
  return { kind: "other-driver", driver };
}

const toSelfRef = (s: { user: { ref: string } } | null) => s?.user.ref;

/**
 * The control strip (design 10, amendment C): one row on the ground with a rule under it, no plate or
 * tint. It shows exactly one state; the primary slot keeps its width across them.
 */
export function Strip() {
  const { state } = useViewport();
  const selfRef = useQuery({ ...sessionQueryOptions, select: toSelfRef }).data;
  const [handingBack, setHandingBack] = useState(false);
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
  return (
    <section
      aria-label="Browser control"
      className="flex min-h-10 flex-wrap items-center gap-x-3 gap-y-2 border-b border-border py-1.5 pointer-coarse:min-h-12"
    >
      <StripBody
        variant={variant}
        onHandBack={() => setHandingBack(true)}
        onCloseNote={closeNote}
        handBackRef={handBackRef}
      />
    </section>
  );
}

function StripBody({
  variant,
  onHandBack,
  onCloseNote,
  handBackRef,
}: {
  variant: StripVariant;
  onHandBack(): void;
  onCloseNote(): void;
  handBackRef(el: HTMLButtonElement | null): void;
}) {
  switch (variant.kind) {
    case "watching":
      return <StripWatching />;
    case "other-driver":
      return <StripOtherDriver driver={variant.driver} />;
    case "drive-here":
      return <StripDriveHere />;
    case "pausing":
      return <StripPausing since={variant.since} />;
    case "driving":
      return <StripDriving onHandBack={onHandBack} handBackRef={handBackRef} />;
    case "grace":
      return <GraceFor holder={variant.holder} until={variant.until} />;
    case "hand-back":
      return <StripHandBack onClose={onCloseNote} />;
  }
}

/** The grace clock: the server's `graceUntil`, else (this window's own drop) two minutes from when it
 *  dropped, read once. */
function GraceFor({ holder, until }: { holder: "you" | { name: string }; until?: string }) {
  const [dropped] = useState(() => new Date(Date.now() + GRACE_MS).toISOString());
  return <StripGrace holder={holder} until={until ?? dropped} />;
}
