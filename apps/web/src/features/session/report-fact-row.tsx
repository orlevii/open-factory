import type { FactCode } from "@open-factory/shared";
import { scanMentions } from "@open-factory/shared/mentions";
import { CircleAlert, CircleCheck, ShieldAlert } from "lucide-react";
import { type ReactNode, useState } from "react";
import { InlineMentions } from "@/components/mention/inline-mentions";
import { formatLastAt, formatTime } from "./format";
import { AgentLink } from "./message-block";
import { CodePlate, QuietLine } from "./quiet-line";
import type { Row } from "./rows";
import { parseWho, whoHandle } from "./who";

const WRITTEN_GAP_MS = 60_000;

/** A quoted line in a fact body could forge the envelope tag, so the store escapes `<` before a
 *  `factory-message` tag as `&lt;` (any number of times, open or close). Decode exactly that back
 *  for display; the result is only ever rendered as text, never as HTML. */
export const decodeFactBody = (body: string) =>
  body.replace(/&lt;(\s*\/?\s*factory-message)/gi, "<$1");

function factIcon(fact: FactCode): ReactNode {
  switch (fact) {
    case "turn_failed":
    case "errored":
      return <CircleAlert aria-hidden="true" className="text-destructive" />;
    case "denied":
      return <ShieldAlert aria-hidden="true" />;
    case "crashed":
    case "work_lost":
      return <CircleAlert aria-hidden="true" />;
    case "recovered":
      return <CircleCheck aria-hidden="true" />;
  }
}

/**
 * A report's fact (DESIGN.md "Session timeline"): a system-tier quiet line. The report is its mention chip, the
 * sentence is the body's first line as the manager saw it, and its quote goes behind "Show details". Merged
 * repeats show their count and last time; a fact delivered more than a minute after it was written says when.
 */
export function ReportFactRow({
  row,
  rowProps,
}: {
  row: Extract<Row, { kind: "report_fact" }>;
  rowProps: Record<string, unknown>;
}) {
  const [open, setOpen] = useState(false);
  const [first = "", ...rest] = decodeFactBody(row.body).split("\n");
  const quote = rest
    .filter((l) => l.startsWith("> "))
    .map((l) => l.slice(2))
    .join("\n");
  const prominent = row.fact === "turn_failed" || row.fact === "errored";
  const aboutRef = parseWho(row.about)?.ref;
  // The sentence leads with the report's own mention (`<@ref|handle>`, as `factFor` writes it): the chip
  // already names it, so that leading mention is dropped. Other mentions in the sentence stay as chips.
  const lead = scanMentions(first).tokens[0];
  const sentence =
    lead && lead.start === 0 && lead.ref === aboutRef ? first.slice(lead.end).trimStart() : first;
  // A merged row stands for several deliveries, so its one "written" time would mislead: only a single fact has one.
  const late =
    row.count === 1 &&
    new Date(row.at).getTime() - new Date(row.writtenAt).getTime() > WRITTEN_GAP_MS;
  return (
    <div {...rowProps}>
      <QuietLine icon={factIcon(row.fact)}>
        {aboutRef ? (
          <AgentLink agentRef={aboutRef} />
        ) : (
          <span className="font-mono text-foreground">@{whoHandle(row.about)}</span>
        )}{" "}
        <span className={`[overflow-wrap:anywhere]${prominent ? " text-foreground" : ""}`}>
          <InlineMentions text={sentence} />
        </span>
        {quote && (
          <>
            {" "}
            <button
              type="button"
              aria-expanded={open}
              onClick={() => setOpen((o) => !o)}
              className="underline-offset-4 hover:underline"
            >
              {open ? "Hide details" : "Show details"}
            </button>
          </>
        )}{" "}
        {row.count > 1 ? (
          <span className="tabular-nums">
            {`${row.count} times · last ${formatLastAt(new Date(row.lastAt), new Date())}`}
          </span>
        ) : (
          <time dateTime={row.at} className="tabular-nums">
            {formatTime(row.at)}
          </time>
        )}
        {late ? (
          <>
            {" "}
            <span
              className="tabular-nums"
              title={`Written ${new Date(row.writtenAt).toLocaleString()}, delivered ${new Date(row.at).toLocaleString()}`}
            >
              written {formatTime(row.writtenAt)}
            </span>
          </>
        ) : null}
      </QuietLine>
      {open && quote && <CodePlate>{quote}</CodePlate>}
    </div>
  );
}
