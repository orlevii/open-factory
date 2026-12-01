import { codexTomlSchema, type ProfileIssue, schemaIssueMessage } from "@open-factory/shared";
import { parse as parseToml, TomlError } from "smol-toml";
import { isMap, isSeq, LineCounter, parseDocument } from "yaml";
import { redactOutput } from "../redact.ts";

export interface ParseError {
  message: string;
  line?: number;
  column?: number;
}

/**
 * Parse errors reach the API and the UI, and file text can be a pasted secret, so a message never carries any: YAML
 * codes whose message is constant keep it, the rest (a token, a version, an alias name) say only "Invalid syntax".
 */
const CONSTANT_YAML_CODES = new Set([
  "BAD_INDENT",
  "DUPLICATE_KEY",
  "BLOCK_AS_IMPLICIT_KEY",
  "BAD_SCALAR_START",
  "MISSING_CHAR",
  "TAB_AS_INDENT",
  "MULTILINE_IMPLICIT_KEY",
]);

export function parseYaml(text: string): {
  value?: unknown;
  error?: ParseError;
  lineOf(path: (string | number)[]): number | undefined;
} {
  const lc = new LineCounter();
  const doc = parseDocument(text, { lineCounter: lc, prettyErrors: false });
  // The first error is often a cascade symptom reported earlier in the file; the last points at the real fault.
  const err = doc.errors.at(-1);
  const lineOf = (p: (string | number)[]) => {
    let node: unknown = doc.contents;
    for (const k of p) {
      if (isMap(node)) node = node.get(k, true);
      else if (isSeq(node)) node = node.get(Number(k), true);
      else return undefined;
    }
    const range = (node as { range?: [number, number, number] } | null | undefined)?.range;
    return range ? lc.linePos(range[0]).line : undefined;
  };
  if (err) {
    const pos = err.linePos?.[0] ?? (err.pos ? lc.linePos(err.pos[0]) : undefined);
    const message = CONSTANT_YAML_CODES.has(err.code)
      ? err.message.split("\n")[0]
      : "Invalid syntax";
    return { error: { message: `YAML: ${message}`, line: pos?.line, column: pos?.col }, lineOf };
  }
  try {
    return { value: doc.toJS() as unknown, lineOf };
  } catch {
    // An alias with no anchor throws, naming the alias.
    return { error: { message: "YAML: Unresolved alias" }, lineOf };
  }
}

/** V8 messages whose text is constant up to the position (no snippet of the input). */
const SAFE_JSON_MESSAGE =
  /^(Expected |Unexpected end of JSON|Unexpected non-whitespace|Bad control|Unterminated string|Bad escaped character|No number after minus sign|Unterminated fractional number|Exponent part is missing)/;
const JSON_LINE_COLUMN = /\(line (\d+) column (\d+)\)$/;
const JSON_POSITION = /at position (\d+)(?: \(line \d+ column \d+\))?$/;

export function parseJson(text: string): { value?: unknown; error?: ParseError } {
  try {
    return { value: JSON.parse(text) as unknown };
  } catch (e) {
    // V8 quotes a snippet of the text in some messages ("Unexpected token 's', "{...}" is not valid JSON"): never keep one.
    const raw = String((e as Error).message);
    const msg = SAFE_JSON_MESSAGE.test(raw) ? raw : "Invalid syntax";
    // V8 ends a message with where it stopped; read it from the raw message (numbers only), so a replaced one keeps it.
    const lc = JSON_LINE_COLUMN.exec(raw);
    if (lc)
      return { error: { message: `JSON: ${msg}`, line: Number(lc[1]), column: Number(lc[2]) } };
    const pm = JSON_POSITION.exec(raw);
    if (pm) {
      const before = text.slice(0, Number(pm[1]));
      const line = before.split("\n").length;
      const column = before.length - (before.lastIndexOf("\n") + 1) + 1;
      return { error: { message: `JSON: ${msg}`, line, column } };
    }
    return { error: { message: `JSON: ${msg}` } };
  }
}

/** `codex.toml` (spec §9.1): TOML, then the strict Codex settings schema; issues name the file and the key. */
export function parseCodexToml(
  text: string,
  err: (file: ProfileIssue["file"], message: string, extra?: Partial<ProfileIssue>) => void,
): Record<string, unknown> {
  let value: unknown;
  try {
    value = parseToml(text);
  } catch (e) {
    if (!(e instanceof TomlError)) throw e;
    // The first line only: smol-toml appends a code excerpt, which could echo a pasted secret.
    err("codex.toml", `TOML: ${redactOutput(e.message.split("\n")[0] ?? "")}`, {
      line: e.line,
      column: e.column,
    });
    return {};
  }
  const r = codexTomlSchema.safeParse(value);
  if (r.success) return value as Record<string, unknown>;
  for (const issue of r.error.issues) {
    const p = issue.path.map(String).join(".");
    err("codex.toml", redactOutput(schemaIssueMessage(p, issue.message)), {
      ...(p ? { path: redactOutput(p) } : {}),
    });
  }
  return {};
}
