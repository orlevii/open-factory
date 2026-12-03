import type { ReactNode, Ref } from "react";
import { useEffect, useId, useState } from "react";
import { StatusMark } from "@/components/agent-avatar";
import { HumanAvatar } from "@/components/human-avatar";
import { Button, buttonVariants } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Spinner } from "@/components/ui/spinner";
import { formatTime } from "@/features/session/format";
import { useMedia } from "@/lib/breakpoints";
import { handBackId, keysHintId } from "./desktop-input";
import { KeyboardToggle } from "./keyboard-toggle";
import { useLiveTasks } from "./stop-confirm";
import { agentName, onLocalClock, useViewport, type ViewportState } from "./viewport-context";
import { ZoomToggle } from "./zoom-toggle";

/** A takeover held at `pausing` by the agent's background tasks (designer's copy, spec §8.2): the
 *  driver reads "Pausing <agent>… its background work is still running", viewers "<name> is taking over
 *  · <agent>'s background work is still running". */
export const PAUSING_FOR_TASKS = "background work is still running";

/** A Stop and take over is stopping the agent's background work (designer's copy, spec §8.2): the
 *  driver reads "Pausing <agent>… stopping its background work", viewers "<name> is taking over ·
 *  stopping <agent>'s background work". */
export const STOPPING_TASKS = {
  driver: (agent: string) => `Pausing ${agent}… stopping its background work`,
  viewer: (name: string, agent: string) =>
    `${name} is taking over · stopping ${agent}'s background work`,
};

/** What a takeover waits for while `pausing`, after "Pausing <agent>…" (design 4). */
export const PAUSING_REASON: Record<NonNullable<ViewportState["pausingFor"]>, string> = {
  turn: "stopping its turn",
  compaction: "waiting for its compaction to finish",
  start: "waiting for it to start",
  stop: "waiting for it to stop",
  tasks: `its ${PAUSING_FOR_TASKS}`,
};

/** Whole seconds as m:ss, for the pause's elapsed time and the idle countdown: "0:42", "1:05". */
export function minSec(seconds: number): string {
  const s = Math.max(0, seconds);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

/** The elapsed time of a pause shows from 10 s (design 4). */
const ELAPSED_FROM_MS = 10_000;
/** The idle countdown starts 60 s before the hand-back (design 8). */
const COUNTDOWN_MS = 60_000;

/** The clock, re-read every `every` ms while given (null: read once). */
function useNow(every: number | null): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (every === null) return;
    setNow(Date.now());
    const id = setInterval(() => setNow(Date.now()), every);
    return () => clearInterval(id);
  }, [every]);
  return now;
}

/** Take over, held in its slot while someone else has the browser: focusable, `aria-disabled`, and the
 *  line saying why is its description. Pressing it does nothing; there is never a force option. */
function HeldTakeOver({ reason }: { reason: string }) {
  return (
    <Button aria-disabled="true" aria-describedby={reason}>
      Take over
    </Button>
  );
}

/** The status side of the strip: one line, wrapping on a phone. There its basis is its own width, so a
 *  status that doesn't fit beside the actions takes a row of its own and the actions wrap under it,
 *  never squeezing the text into a column (from 640px it shares the row and wraps inside). */
function Status({ children }: { children?: ReactNode }) {
  return (
    <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-2 gap-y-1 text-sm max-sm:basis-auto">
      {children}
    </div>
  );
}

/** The primary slot: it keeps its width across states, so the button never moves (design 10). On a
 *  phone it fills what its row leaves (its own row once the status wrapped), its buttons at the end. */
function Primary({ children }: { children?: ReactNode }) {
  return (
    <div
      data-strip-primary=""
      className="flex min-w-28 shrink-0 flex-wrap justify-end gap-2 max-sm:grow"
    >
      {children}
    </div>
  );
}

/** Watching: "Live" as a still 6px signal dot (never pulsing), and Take over. When the agent's live
 *  summary already lists background work, Take over opens the Stop confirm directly (`onStop`); the
 *  server's `background_work` refusal stays the guard. Right after a `stop_failed` (its notice still
 *  showing) it reads Stop and take over…: the stop can be tried again (designer). */
export function StripWatching({ onStop }: { onStop(): void }) {
  const { state, actions, meta } = useViewport();
  const tasks = useLiveTasks(meta.agent.ref);
  const retry = tasks.length > 0 && state.notice?.kind === "stop_failed";
  return (
    <>
      <Status>
        {state.source === "live" && (
          <span className="inline-flex items-center gap-1.5">
            <span aria-hidden="true" className="size-1.5 rounded-full bg-signal" />
            Live
          </span>
        )}
      </Status>
      <Primary>
        <Button onClick={() => (tasks.length > 0 ? onStop() : actions.takeOver())}>
          {retry ? "Stop and take over…" : "Take over"}
        </Button>
      </Primary>
    </>
  );
}

/** Someone else has the browser: Take over stays in its slot, held. The duration is settled (minutes,
 *  not a ticking clock). */
export function StripOtherDriver({ driver }: { driver: NonNullable<ViewportState["driver"]> }) {
  const id = useId();
  const now = useNow(30_000);
  const minutes = Math.max(1, Math.floor((now - Date.parse(driver.since)) / 60_000));
  return (
    <>
      <Status>
        <HumanAvatar name={driver.name} />
        <span id={id}>{`${driver.name} has the browser · ${minutes} min`}</span>
      </Status>
      <Primary>
        <HeldTakeOver reason={id} />
      </Primary>
    </>
  );
}

/** Someone else is taking over. Waiting on the agent's background work, or stopping it (the server's
 *  `stopping`), there is nothing to press (designer); otherwise Take over stays in its slot, held. */
export function StripOtherPausing({
  driver,
  pausingFor,
}: {
  driver: NonNullable<ViewportState["driver"]>;
  pausingFor: ViewportState["pausingFor"];
}) {
  const { state, meta } = useViewport();
  const id = useId();
  const name = agentName(meta.agent);
  const tasks = pausingFor === "tasks";
  const stopping = state.stopping === true;
  return (
    <>
      <Status>
        <HumanAvatar name={driver.name} />
        <span id={id}>
          {stopping
            ? STOPPING_TASKS.viewer(driver.name, name)
            : tasks
              ? `${driver.name} is taking over · ${name}'s ${PAUSING_FOR_TASKS}`
              : `${driver.name} is taking over · pausing ${name}…`}
        </span>
      </Status>
      <Primary>{!tasks && !stopping && <HeldTakeOver reason={id} />}</Primary>
    </>
  );
}

/** This person drives in another window: Drive here moves the drive to this one (design 5). */
export function StripDriveHere() {
  const { actions } = useViewport();
  return (
    <>
      <Status>
        <span>You have the browser in another window</span>
      </Status>
      <Primary>
        <Button onClick={() => actions.takeOver()}>Drive here</Button>
      </Primary>
    </>
  );
}

/** Pausing: what the takeover waits for, the elapsed time after 10 s, and Cancel (design 4). Held by
 *  the agent's background work (`tasks`), the primary slot offers Stop and take over… (designer) while
 *  the live summary lists a task; it opens the Stop confirm (`onStop`). While the stop is under way
 *  (`stopping`: the server's flag, or this window's confirm before it arrives) the line says so, and
 *  the button's place stays, empty, so Cancel doesn't move. */
export function StripPausing({
  since,
  stopping,
  onStop,
  onCancel,
}: {
  /** When the takeover began (the first Take over), for the elapsed time. */
  since: string;
  stopping: boolean;
  onStop(): void;
  onCancel(): void;
}) {
  const { state, meta } = useViewport();
  const tasks = useLiveTasks(meta.agent.ref);
  const stoppable = state.pausingFor === "tasks" && !stopping && tasks.length > 0;
  const now = useNow(1_000);
  const elapsed = now - Date.parse(since);
  const name = agentName(meta.agent);
  const reason = state.pausingFor ? ` ${PAUSING_REASON[state.pausingFor]}` : "";
  const time = elapsed >= ELAPSED_FROM_MS ? ` · ${minSec(Math.floor(elapsed / 1000))}` : "";
  const line = stopping ? STOPPING_TASKS.driver(name) : `Pausing ${name}…${reason}`;
  return (
    <>
      <Status>
        <Spinner size="text" />
        <span>{`${line}${time}`}</span>
      </Status>
      <Primary>
        {stoppable && <Button onClick={onStop}>Stop and take over…</Button>}
        {stopping && (
          <span
            aria-hidden="true"
            data-strip-placeholder=""
            // On a phone the actions have their own row, end-aligned: Cancel stays put without it.
            className={buttonVariants({ className: "invisible max-sm:hidden" })}
          >
            Stop and take over…
          </span>
        )}
        <Button variant="ghost" onClick={onCancel}>
          Cancel
        </Button>
      </Primary>
    </>
  );
}

/** Driving: the paused banner (of-cpo), who else watches, the idle countdown when it runs, and Hand back.
 *  On a touch screen the Zoom and Keyboard toggles sit before Hand back (spec §8.3, amendment E). */
export function StripDriving({
  onHandBack,
  handBackRef,
}: {
  onHandBack(): void;
  handBackRef: Ref<HTMLButtonElement>;
}) {
  const { state, meta } = useViewport();
  const name = agentName(meta.agent);
  const touch = useMedia("(pointer: coarse)");
  return (
    <>
      <Status>
        <StatusMark status="paused" size={12} />
        <span>{`${name} is paused while you have the browser. Messages to it wait until you hand back.`}</span>
        <Watchers names={state.viewers.names} count={state.viewers.count} />
        {state.idleAt && (
          <IdleCountdown key={state.idleAt} idleAt={onLocalClock(state.idleAt, state.skew)} />
        )}
        {/* Desktop only (the frame's description): a phone types through the Keyboard toggle. */}
        <span
          id={keysHintId(meta.agent.ref)}
          className="text-[0.8125rem] text-muted-foreground pointer-coarse:hidden"
        >
          Typing goes to the browser · F6 to leave
        </span>
      </Status>
      <Primary>
        {touch && (
          <>
            <ZoomToggle />
            <KeyboardToggle />
          </>
        )}
        <Button id={handBackId(meta.agent.ref)} ref={handBackRef} onClick={onHandBack}>
          Hand back
        </Button>
      </Primary>
    </>
  );
}

/** "N others watching" (distinct humans other than the driver), nothing at 0; the names on press. */
function Watchers({ count, names }: { count: number; names: string[] }) {
  if (count === 0) return null;
  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button variant="ghost" size="sm" className="font-normal text-muted-foreground">
          {count === 1 ? "1 other watching" : `${count} others watching`}
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-auto text-sm">
        <ul>
          {names.map((n) => (
            <li key={n}>{n}</li>
          ))}
        </ul>
      </PopoverContent>
    </Popover>
  );
}

/** "Handing back in 0:59 without input" in whole seconds from 60 s out, with Keep the browser; a polite
 *  live region says it once (design 8, amendment F). One timeout waits for the 60 s mark; only then does
 *  the clock tick. The region mounts empty, so the line is announced even when `idleAt` arrives inside
 *  the last minute. */
function IdleCountdown({ idleAt }: { idleAt: string }) {
  const { actions } = useViewport();
  const end = Date.parse(idleAt);
  const [started, setStarted] = useState(false);
  useEffect(() => {
    const wait = end - COUNTDOWN_MS - Date.now();
    if (wait <= 0) {
      setStarted(true);
      return;
    }
    const t = setTimeout(() => setStarted(true), wait);
    return () => clearTimeout(t);
  }, [end]);
  const now = useNow(started ? 1_000 : null);
  const left = end - now;
  const shown = started && left > 0;
  return (
    <>
      <span role="status" className="sr-only">
        {started ? "Handing back in 1 minute without input" : ""}
      </span>
      {shown && (
        <span className="inline-flex items-center gap-2">
          <span className="tabular-nums">{`Handing back in ${minSec(Math.ceil(left / 1000))} without input`}</span>
          <Button variant="ghost" size="sm" onClick={() => actions.keepalive()}>
            Keep the browser
          </Button>
        </span>
      )}
    </>
  );
}

/** Grace: the driver's connection dropped, and the browser is theirs until the server's clock time
 *  (design 11). `holder` "you" is this window's own dropped drive: until the server's `graceUntil`
 *  arrives it says only that it reconnects, never a guessed time. */
export function StripGrace({
  holder,
  until,
}: {
  holder: "you" | { name: string };
  until?: string;
}) {
  const id = useId();
  const time = until ? formatTime(until) : null;
  return (
    <>
      <Status>
        <span id={id}>
          {holder !== "you"
            ? `${holder.name}'s connection dropped. ${time ? `Handing back at ${time} unless they return.` : "Handing back unless they return."}`
            : time
              ? `Connection lost. Reconnecting… You keep the browser until ${time}.`
              : "Connection lost. Reconnecting…"}
        </span>
      </Status>
      {/* The slot stays: Take over held for a viewer; empty while this window reconnects. */}
      <Primary>{holder !== "you" && <HeldTakeOver reason={id} />}</Primary>
    </>
  );
}
