import { parse } from "yaml";

type Split = { rows: { key: string; value: string }[] | null; error: string | null; body: string };

const BLOCK = /^---[ \t]*\r?\n(?:([\s\S]*?)\r?\n)?---[ \t]*(?:\r?\n|$)/;

/** A value as one line of text. A self-referencing alias (`&x [*x]`) can't be written as JSON: it is named instead. */
const show = (v: unknown): string => {
  if (typeof v === "string") return v;
  if (v === null || v === undefined) return "";
  try {
    return JSON.stringify(v);
  } catch {
    return "[unrepresentable]";
  }
};

/** A YAML error's first line, without the trailing colon its code frame leaves on it. */
const firstLine = (message: string): string =>
  (message.split("\n")[0] ?? "").trimEnd().replace(/:$/, "").trimEnd();

/** A leading `---` … `---` block parsed as YAML: its rows and the body after it. No block: `rows` is null and
 *  the body is the whole text. A block that isn't a YAML map: `error` is set, `rows` is null and the body is
 *  the whole text. An empty block is no rows. */
export function splitFrontmatter(text: string): Split {
  const m = BLOCK.exec(text);
  if (!m) return { rows: null, error: null, body: text };
  let doc: unknown;
  try {
    doc = parse(m[1] ?? "");
  } catch (e) {
    return {
      rows: null,
      error: e instanceof Error ? firstLine(e.message) : "Invalid YAML",
      body: text,
    };
  }
  if (doc === null || doc === undefined)
    return { rows: [], error: null, body: text.slice(m[0].length) };
  if (typeof doc !== "object" || Array.isArray(doc))
    return { rows: null, error: "The front matter is not a list of keys", body: text };
  const rows = Object.entries(doc).map(([key, value]) => ({ key, value: show(value) }));
  return { rows, error: null, body: text.slice(m[0].length) };
}
