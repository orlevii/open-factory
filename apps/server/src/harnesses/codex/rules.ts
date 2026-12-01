/** `<CODEX_HOME>/rules/default.rules` (spec §13.2): one forbidden prefix rule per command; tokens are JSON-quoted. */
export function renderRules(forbidden: string[][]): string {
  return forbidden
    .map(
      (tokens) =>
        `prefix_rule(pattern=[${tokens.map((t) => JSON.stringify(t)).join(", ")}], decision="forbidden")\n`,
    )
    .join("");
}
