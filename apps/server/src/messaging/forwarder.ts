import { quoteReported } from "@open-factory/harness";
import type { FactCode } from "@open-factory/shared";

/**
 * One fact a report forwards to its manager (spec §9.1): a factory fact about the report, sent as `@factory` with
 * `subject_agent_id` = the report. A report's own text is not forwarded.
 */
export type Forward = {
  agentId: string;
  fact: FactCode;
  body: string;
  /** The report's own session event the fact came from (the web's deep link); absent for a fact with no source event. */
  subjectSeq?: number;
};

export type FactDetail = {
  /** Report-controlled text, quoted (spec §9.2). */
  text?: string;
  /** The denied tool's name. */
  tool?: string;
  /** Lost background work: task descriptions and cron schedules, quoted one per line. */
  lost?: { tasks: string[]; crons: string[] };
};

/**
 * The body of a factory fact (spec §9.1). `subject` is the subject's mention, `<@ref>`. What the report controls (an error
 * message, a denial reason, `last_error`, task descriptions) is quoted by `quoteReported`, which neutralises envelope tags.
 */
export function factFor(kind: FactCode, subject: string, detail: FactDetail = {}): string {
  const reported = (lead: string, intro = `Reported by ${subject}:`) =>
    detail.text !== undefined && detail.text !== ""
      ? `${lead} ${quoteReported(intro, detail.text)}`
      : lead;
  switch (kind) {
    case "turn_failed":
      return reported(`A turn of ${subject} failed.`);
    case "denied":
      return reported(
        `${detail.tool ?? "A tool"} was denied for ${subject}.`,
        `The reason, reported by ${subject}:`,
      );
    case "crashed":
      return `${subject} stopped unexpectedly during a turn; one automatic recovery is under way.`;
    case "errored":
      return reported(`${subject} is errored and needs a human.`);
    case "recovered":
      return `${subject} recovered.`;
    case "work_lost": {
      const lead = `Background work of ${subject} was stopped.`;
      const lines = [...(detail.lost?.tasks ?? []), ...(detail.lost?.crons ?? [])];
      return lines.length
        ? `${lead} ${quoteReported(`Reported by ${subject}:`, lines.join("\n"))}`
        : lead;
    }
  }
}
