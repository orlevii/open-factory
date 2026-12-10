import type { FactCode } from "@open-factory/shared";
import { CircleAlert, CircleCheck, ShieldAlert } from "lucide-react";
import { type ReactNode, useState } from "react";
import { Mention } from "@/components/mention/mention";
import { formatLastAt, formatTime } from "./format";
import { CodePlate, QuietLine } from "./quiet-line";
import type { Row } from "./rows";
import { parseWho, whoHandle } from "./who";

const HAPPENED_GAP_MS = 60_000;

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

/** The fact line's wording, in one place: each sentence is the report's chip plus what happened (never the
 *  server's prose, which is written for the manager agent). `tool` is the denied tool's name, when known. */
export const FACT_SENTENCE: Record<FactCode, (chip: ReactNode, tool?: string) => ReactNode> = {
  errored: (chip) => <>{chip} errored and needs a human</>,
  denied: (chip, tool) => (
    <>
      {chip}: {tool ?? "a tool"} was denied
    </>
  ),
  turn_failed: (chip) => <>{chip}: a turn failed</>,
  recovered: (chip) => <>{chip} recovered</>,
  crashed: (chip) => <>{chip} crashed and is restarting</>,
  work_lost: (chip) => <>{chip} lost background work</>,
};

/** The denied tool's name, read from the first line of the body (`factFor`: "<tool> was denied for <report>.");
 *  undefined when the body names none ("A tool was denied"). */
const deniedTool = (first: string): string | undefined => {
  const tool = /^(.+?) was denied for /.exec(first)?.[1];
  return tool && tool !== "A tool" ? tool : undefined;
};

/** A separator stays with what follows it, and the pair never breaks in the middle. The breakable space before
 *  it (outside the nowrap span) is where the line may wrap between units. */
const Part = ({ children }: { children: ReactNode }) => (
  <>
    {" "}
    <span className="whitespace-nowrap">
      {"· "}
      {children}
    </span>
  </>
);

/**
 * A report's fact (DESIGN.md "Session timeline"): a system-tier quiet line built from its fact code and the
 * report: the report's chip, then the sentence, time and Show details, each after " · ". The body's quote goes
 * behind "Show details". Merged repeats show their count and last time as one unit; a fact delivered more than a
 * minute after it happened says when it happened.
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
  const chip = aboutRef ? (
    <Mention principalRef={aboutRef} />
  ) : (
    <span className="font-mono text-foreground">@{whoHandle(row.about)}</span>
  );
  // A merged row stands for several deliveries, so its one "happened" time would mislead: only a single fact has one.
  const late =
    row.count === 1 &&
    new Date(row.at).getTime() - new Date(row.writtenAt).getTime() > HAPPENED_GAP_MS;
  return (
    <div {...rowProps}>
      <div className="flex min-h-8 items-center">
        <QuietLine icon={factIcon(row.fact)}>
          <span className={prominent ? "text-foreground" : undefined}>
            {FACT_SENTENCE[row.fact](chip, row.fact === "denied" ? deniedTool(first) : undefined)}
          </span>
          {row.count > 1 ? (
            <Part>
              <span className="tabular-nums">
                {`${row.count} times · last ${formatLastAt(new Date(row.lastAt), new Date())}`}
              </span>
            </Part>
          ) : (
            <Part>
              <time
                dateTime={row.at}
                className="tabular-nums"
                title={
                  late
                    ? `Happened ${new Date(row.writtenAt).toLocaleString()}, delivered ${new Date(row.at).toLocaleString()}`
                    : undefined
                }
              >
                {formatTime(row.at)}
              </time>
            </Part>
          )}
          {late && (
            <Part>
              <span className="tabular-nums">happened {formatTime(row.writtenAt)}</span>
            </Part>
          )}
          {quote && (
            <Part>
              <button
                type="button"
                aria-expanded={open}
                onClick={() => setOpen((o) => !o)}
                className="underline-offset-4 hover:underline"
              >
                {open ? "Hide details" : "Show details"}
              </button>
            </Part>
          )}
        </QuietLine>
      </div>
      {open && quote && <CodePlate>{quote}</CodePlate>}
    </div>
  );
}
