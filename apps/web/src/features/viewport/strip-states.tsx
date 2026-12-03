import type { ReactNode, Ref } from "react";
import { useEffect, useState } from "react";
import { StatusMark } from "@/components/agent-avatar";
import { HumanAvatar } from "@/components/human-avatar";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Spinner } from "@/components/ui/spinner";
import { formatDuration, formatTime } from "@/features/session/format";
import { useViewport, type ViewportState } from "./viewport-context";

/** PROVISIONAL, needs designer confirmation: spec §8.2 has no copy for a takeover held at `pausing`
 *  by background tasks. It covers both ways there: a Stop and take over waiting for its tasks to stop,
 *  and a plain Take over a task started under, which Cancel ends. */
export const PAUSING_FOR_TASKS = "waiting for its background work to end";

/** What a takeover waits for while `pausing`, after "Pausing <agent>…" (design 4). */
export const PAUSING_REASON: Record<NonNullable<ViewportState["pausingFor"]>, string> = {
  turn: "stopping its turn",
  compaction: "waiting for its compaction to finish",
  start: "waiting for it to start",
  stop: "waiting for it to stop",
  tasks: PAUSING_FOR_TASKS,
};

/** The elapsed time of a pause shows from 10 s (design 4). */
const ELAPSED_FROM_MS = 10_000;
/** The idle countdown starts 60 s before the hand-back (design 8). */
const COUNTDOWN_MS = 60_000;
/** How long a dropped driver keeps the browser (the server's grace). */
export const GRACE_MS = 2 * 60_000;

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

const agentName = (agent: { ref: string; name: string }) => agent.name || agent.ref;

/** The status side of the strip: one line, wrapping on a phone. */
function Status({ children }: { children?: ReactNode }) {
  return (
    <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-2 gap-y-1 text-sm">
      {children}
    </div>
  );
}

/** The primary slot: it keeps its width across states, so the button never moves (design 10). */
function Primary({ children }: { children?: ReactNode }) {
  return <div className="flex min-w-28 shrink-0 justify-end gap-2">{children}</div>;
}

/** Watching: "Live" as a still 6px signal dot (never pulsing), and Take over. */
export function StripWatching() {
  const { state, actions } = useViewport();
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
        <Button onClick={() => actions.takeOver()}>Take over</Button>
      </Primary>
    </>
  );
}

/** Someone else has the browser, or is taking it: Take over stays in its slot, disabled-shaped, and
 *  there is never a force option. The duration is settled (minutes, not a ticking clock). */
export function StripOtherDriver({ driver }: { driver: NonNullable<ViewportState["driver"]> }) {
  const { state, meta } = useViewport();
  const now = useNow(30_000);
  const minutes = Math.max(1, Math.floor((now - Date.parse(driver.since)) / 60_000));
  return (
    <>
      <Status>
        <HumanAvatar name={driver.name} />
        <span>
          {state.phase === "pausing"
            ? `${driver.name} is taking over · pausing ${agentName(meta.agent)}…`
            : `${driver.name} has the browser · ${minutes} min`}
        </span>
      </Status>
      <Primary>
        <Button disabled>Take over</Button>
      </Primary>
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

/** Pausing: what the takeover waits for, the elapsed time after 10 s, and Cancel (design 4). */
export function StripPausing({ since }: { since: string }) {
  const { state, actions, meta } = useViewport();
  const now = useNow(1_000);
  const elapsed = now - Date.parse(since);
  const reason = state.pausingFor ? ` ${PAUSING_REASON[state.pausingFor]}` : "";
  const time = elapsed >= ELAPSED_FROM_MS ? ` · ${formatDuration(elapsed)}` : "";
  return (
    <>
      <Status>
        <Spinner size="text" />
        <span>{`Pausing ${agentName(meta.agent)}…${reason}${time}`}</span>
      </Status>
      <Primary>
        <Button variant="ghost" onClick={() => actions.handBack()}>
          Cancel
        </Button>
      </Primary>
    </>
  );
}

/** Driving: the paused banner (of-cpo), who else watches, the idle countdown when it runs, and Hand back. */
export function StripDriving({
  onHandBack,
  handBackRef,
}: {
  onHandBack(): void;
  handBackRef: Ref<HTMLButtonElement>;
}) {
  const { state, meta } = useViewport();
  const name = agentName(meta.agent);
  return (
    <>
      <Status>
        <StatusMark status="paused" size={12} />
        <span>{`${name} is paused while you have the browser. Messages to it wait until you hand back.`}</span>
        <Watchers names={state.viewers.names} count={state.viewers.count} />
        {state.idleAt && <IdleCountdown key={state.idleAt} idleAt={state.idleAt} />}
      </Status>
      <Primary>
        <Button ref={handBackRef} onClick={onHandBack}>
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
 *  live region says it once (design 8, amendment F). */
function IdleCountdown({ idleAt }: { idleAt: string }) {
  const { actions } = useViewport();
  const now = useNow(1_000);
  const left = Date.parse(idleAt) - now;
  const shown = left <= COUNTDOWN_MS && left > 0;
  const s = Math.ceil(Math.max(0, left) / 1000);
  return (
    <>
      {/* Mounted with the countdown and never changed, so it is announced once. */}
      <span role="status" className="sr-only">
        {shown ? "Handing back in 1 minute without input" : ""}
      </span>
      {shown && (
        <span className="inline-flex items-center gap-2">
          <span className="tabular-nums">{`Handing back in ${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")} without input`}</span>
          <Button variant="ghost" size="sm" onClick={() => actions.keepalive()}>
            Keep the browser
          </Button>
        </span>
      )}
    </>
  );
}

/** Grace: the driver's connection dropped, and the browser is theirs until a clock time (design 11).
 *  `holder` "you" is this person's own dropped connection; otherwise the driver's name. */
export function StripGrace({ holder, until }: { holder: "you" | { name: string }; until: string }) {
  const time = formatTime(until);
  return (
    <>
      <Status>
        <span>
          {holder === "you"
            ? `Connection lost. Reconnecting… You keep the browser until ${time}.`
            : `${holder.name}'s connection dropped. Handing back at ${time} unless they return.`}
        </span>
      </Status>
      {/* The slot stays: Take over held for a viewer; empty while this window reconnects. */}
      <Primary>{holder !== "you" && <Button disabled>Take over</Button>}</Primary>
    </>
  );
}
