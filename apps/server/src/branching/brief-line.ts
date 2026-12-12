const LIMIT = 80;

/** A brief's first non-empty line, cut at 80 characters with "…" appended when cut (Q78). */
export function briefLine(brief: string): string {
  const line = brief.trim().split(/\r?\n/, 1)[0]?.trim() ?? "";
  return line.length > LIMIT ? `${line.slice(0, LIMIT)}…` : line;
}
