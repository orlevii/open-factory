import type { Envelope } from "@open-factory/shared";
import { Users } from "lucide-react";
import type { ReactNode } from "react";
import { QuietLine } from "./quiet-line";
import { Actor, terminatedPhrase } from "./spawn-block";

/** One line per peer event, built from `subject`, never from prose. */
export function PeerLine({
  envelope,
  rowProps,
}: {
  envelope: Envelope;
  rowProps: Record<string, unknown>;
}) {
  const s = envelope.subject;
  const who = s ? (
    <>
      <span className="font-mono text-foreground">@{s.handle}</span> · {s.displayName}
    </>
  ) : null;
  let what: ReactNode = "Your neighborhood changed";
  if (s) {
    if (!s.left)
      what = (
        <>
          {who} joined as your {s.relation}
        </>
      );
    else if (s.left.reason === "archived") what = <>{who} left: archived</>;
    else if (s.left.reason === "terminated")
      what = (
        <>
          {who} left: terminated {terminatedPhrase(s.left.by)}
        </>
      );
    else
      what = (
        <>
          {who} left: now reports to <Actor by={s.left.to} />
        </>
      );
  }
  return (
    <QuietLine rowProps={rowProps} icon={<Users aria-hidden="true" />}>
      {what}
    </QuietLine>
  );
}
