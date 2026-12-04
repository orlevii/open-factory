import { CircleAlert } from "lucide-react";
import { Fragment } from "react";
import { UntrustedProse } from "@/components/untrusted-text";
import { formatTime } from "@/features/session/format";
import type { ViewportNotice } from "./viewport-context";

/** Why the drive ended, said to everyone (spec §8.2): `your` when the signed-in person drove. */
function handedBackText(
  n: Extract<ViewportNotice, { kind: "handed_back" }>,
  agent: string,
  selfRef: string | undefined,
): string {
  switch (n.reason) {
    case "handed_back":
      return `Handed back · ${formatTime(n.at)}`;
    case "idle":
      return "Handed back: no input for 10 minutes";
    case "disconnected":
      return `Handed back: ${n.driver && n.driver.ref === selfRef ? "your" : "their"} connection dropped`;
    case "server_restart":
      return "Handed back: the factory restarted";
    case "agent_ended":
      return `Handed back: ${agent} ended`;
  }
}

/** The alert icon before an error line that needs acting on (designer: a stop, a hand-back or a start that failed). */
function AlertIcon() {
  return (
    <CircleAlert
      aria-hidden="true"
      className="mr-1.5 inline size-3.5 shrink-0 align-[-0.1875rem]"
    />
  );
}

/** The line itself; task descriptions are the agent's words, so they go through UntrustedProse. */
function NoticeText({
  notice,
  agent,
  selfRef,
}: {
  notice: ViewportNotice;
  agent: string;
  selfRef: string | undefined;
}) {
  switch (notice.kind) {
    case "driver_present":
      return <>{`${notice.holder ?? "Someone else"} took the browser first.`}</>;
    case "stop_failed":
      if (notice.tasks.length === 0)
        return (
          <>
            <AlertIcon />
            Couldn't stop its background tasks
          </>
        );
      // Task names are the agent's words: curly-quoted and joined as the Session's stop rows join them
      // ("“a”, “b” and “c”").
      return (
        <>
          <AlertIcon />
          {"Couldn't stop "}
          {notice.tasks.map((t, i, all) => (
            <Fragment key={t.taskId}>
              {i > 0 && (i === all.length - 1 ? " and " : ", ")}
              {"“"}
              <UntrustedProse text={t.description} />
              {"”"}
            </Fragment>
          ))}
        </>
      );
    case "agent_ended":
      return <>{`${agent} has ended, so its browser can't be taken over.`}</>;
    case "not_driver":
      return <>You don't have the browser any more.</>;
    case "pausing":
      return <>{`${agent} isn't paused yet, so that input wasn't sent.`}</>;
    case "hand_back_failed":
      return (
        <>
          <AlertIcon />
          Couldn't hand back. Try again.
        </>
      );
    case "start_failed":
      return (
        <>
          <AlertIcon />
          Couldn't start the browser. Try again.
        </>
      );
    case "last_tab":
      return <>The browser keeps its last tab open.</>;
    case "bad_url":
      return <>Type a web address (http or https)</>;
    case "moved":
      return <>{`Moved to another window · ${formatTime(notice.at)}`}</>;
    case "handed_back":
      return <>{handedBackText(notice, agent, selfRef)}</>;
    case "paste_truncated":
      return <>{`Pasted the first ${notice.max.toLocaleString("en-US")} characters`}</>;
    case "pasted":
      return <>{`Pasted · ${formatTime(notice.at)}`}</>;
    case "paste_no_field":
      return <>Tap a text field first, then Paste.</>;
  }
}

/** Only a real failure the person can act on is crimson, with the alert icon: a stop, a hand-back or a
 *  browser start that didn't happen. Everything else (a hand-back and why, a race lost, a refusal) is an
 *  outcome, muted. */
const isError = (n: ViewportNotice) =>
  n.kind === "stop_failed" || n.kind === "hand_back_failed" || n.kind === "start_failed";

/**
 * The strip's transient line: a refusal or a race, a moved drive, or a hand-back and why. Inline, never
 * a toast (spec §8.2). The live region stays mounted (empty when there is nothing to say), so each new
 * line is announced, and its line is reserved, so a notice never pushes the frame down.
 */
export function StripNotice({
  notice,
  agent,
  selfRef,
}: {
  notice: ViewportNotice | undefined;
  agent: string;
  selfRef: string | undefined;
}) {
  return (
    <p
      role="status"
      className={`-mt-1 min-h-[1.125rem] basis-full text-[0.8125rem] leading-[1.125rem] ${notice && isError(notice) ? "text-destructive" : "text-muted-foreground"}`}
    >
      {notice && <NoticeText key={notice.id} notice={notice} agent={agent} selfRef={selfRef} />}
    </p>
  );
}
