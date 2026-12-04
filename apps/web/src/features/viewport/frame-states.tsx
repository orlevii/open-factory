import type { ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { ELAPSED_FROM_MS, minSec, SPINNER_AFTER_MS, useAfter, useNow } from "./clock";
import { agentName, type BrowserUnsupported, useViewport } from "./viewport-context";

/**
 * The frame's lines with no live browser (browser spec §8.3): each state is its own component, chosen by
 * `browser.state` in `Frame`. They replace the image in the same box, never a frozen frame: the state
 * first (in ink when a muted hint follows), then the hint. No orange anywhere: that is the focus ring's.
 */

/** The lines' box over the hidden canvas. */
function FrameLines({ children }: { children: ReactNode }) {
  return (
    <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 p-4 text-center text-sm text-muted-foreground">
      {children}
    </div>
  );
}

/** The state's line, announced (status). In ink when a hint or an action follows it. */
function InkTitle({ children }: { children: ReactNode }) {
  return (
    <p role="status" className="text-foreground">
      {children}
    </p>
  );
}

/** A state's line that stands alone, muted. */
function MutedTitle({ children }: { children: ReactNode }) {
  return <p role="status">{children}</p>;
}

function Hint({ children }: { children: ReactNode }) {
  return <p className="text-muted-foreground">{children}</p>;
}

/** The spinner before a wait's line, only once it has taken 200 ms (each mount starts its own wait). */
export function DelayedSpinner({ className }: { className?: string }) {
  const slow = useAfter(SPINNER_AFTER_MS);
  return slow ? <Spinner size="text" className={className} /> : null;
}

/** The browser starting, as the strip and the frame both say it: "Starting the browser…", or while the
 *  image downloads "Downloading the browser (first use)…" with its elapsed time; a plain start's time
 *  shows from 10 s (the Long operations rule). `since` is when the start began, on this window's clock. */
export function useStartingText(since: string | undefined): string {
  const { state } = useViewport();
  const now = useNow(1_000);
  const pulling = state.browser.pulling === true;
  const elapsed = since ? Math.max(0, now - Date.parse(since)) : 0;
  const time =
    pulling || elapsed >= ELAPSED_FROM_MS ? ` · ${minSec(Math.floor(elapsed / 1000))}` : "";
  return `${pulling ? "Downloading the browser (first use)…" : "Starting the browser…"}${time}`;
}

/** Before the socket hears the browser's state: "Connecting…", with its spinner after 200 ms. */
export function ConnectingFrame() {
  return (
    <FrameLines>
      <p role="status" data-connecting="" className="inline-flex items-center gap-2">
        <DelayedSpinner />
        Connecting…
      </p>
    </FrameLines>
  );
}

/** This window's socket dropped and is coming back. */
export function ReconnectingFrame() {
  return (
    <FrameLines>
      <MutedTitle>Reconnecting…</MutedTitle>
    </FrameLines>
  );
}

/** The socket gave up after its attempts: Retry starts it over (the connection, never the browser). */
export function ConnectionLostFrame() {
  const { actions } = useViewport();
  return (
    <FrameLines>
      <InkTitle>Can't reach the browser</InkTitle>
      <Button variant="ghost" onClick={actions.retry}>
        Retry
      </Button>
    </FrameLines>
  );
}

/** Sleeping: watching never starts it; the agent using it or a Take over does (P11). */
export function SleepingFrame() {
  const { meta } = useViewport();
  const name = agentName(meta.agent);
  return (
    <FrameLines>
      <InkTitle>{`${name}'s browser is sleeping`}</InkTitle>
      <Hint>{`It wakes when ${name} uses it, or when you take over.`}</Hint>
    </FrameLines>
  );
}

/** Starting (the agent's start, or a Take over's): muted, with the spinner after 200 ms. */
export function StartingFrame() {
  const { state } = useViewport();
  const text = useStartingText(state.browser.since);
  return (
    <FrameLines>
      <p role="status" className="inline-flex items-center gap-2">
        <DelayedSpinner />
        {text}
      </p>
    </FrameLines>
  );
}

/**
 * Unreachable: a start or attach failed, or the browser dropped. The driver's Retry asks the server to
 * start it again (a Take over from the driver's own socket). A viewer gets no Retry: watching never starts
 * the browser, so it would be a dead button; Take over does.
 */
export function UnreachableFrame() {
  const { state, actions } = useViewport();
  return (
    <FrameLines>
      <InkTitle>Can't reach the browser</InkTitle>
      {state.you === "driver" ? (
        <Button variant="ghost" onClick={() => actions.takeOver()}>
          Retry
        </Button>
      ) : (
        <Hint>Take over to try starting it again.</Hint>
      )}
    </FrameLines>
  );
}

/** Why this setup can't run the browser, in plain words (browser spec §4.5). */
export const UNSUPPORTED_REASON: Record<BrowserUnsupported, string> = {
  rootless: "Docker here is rootless.",
  remote: "Docker here is remote.",
  root: "The factory runs as root.",
};

/** Unsupported: this factory can't run the browser; Take over is held. */
export function UnsupportedFrame() {
  const { state } = useViewport();
  const reason = state.browser.reason;
  return (
    <FrameLines>
      <InkTitle>This factory can't run the browser</InkTitle>
      {reason && <Hint>{UNSUPPORTED_REASON[reason]}</Hint>}
    </FrameLines>
  );
}

/** The line for the browser's state, or nothing while it is live (the image shows). */
export function FrameState() {
  const { state } = useViewport();
  if (state.gaveUp) return <ConnectionLostFrame />;
  switch (state.browser.state) {
    case "awake":
      return null;
    case "connecting":
      return <ConnectingFrame />;
    case "reconnecting":
      return <ReconnectingFrame />;
    case "sleeping":
      return <SleepingFrame />;
    case "starting":
      return <StartingFrame />;
    case "unreachable":
      return <UnreachableFrame />;
    case "unsupported":
      return <UnsupportedFrame />;
  }
}
