import { canonicalJson } from "@open-factory/shared";
import { parse, stringify } from "smol-toml";
import { isRec } from "./tolerant";

type Rec = Record<string, unknown>;

/** A TOML file's top-level table, `{}` for an empty file, or null when it doesn't parse. */
export function readTomlRecord(text: string): Rec | null {
  if (text.trim() === "") return {};
  try {
    const v: unknown = parse(text);
    return isRec(v) ? v : null;
  } catch {
    return null;
  }
}

/**
 * Applies `update` to the file's top-level table and writes it back. An unchanged table keeps the text as it was
 * (comments included); text that doesn't parse is left as is (Raw is where it gets fixed). A changed table is
 * re-serialized, so comments in it don't survive a form edit.
 */
export function writeTomlRecord(text: string, update: (prev: Rec) => Rec): string {
  const prev = readTomlRecord(text);
  if (!prev) return text;
  const next = update(prev);
  if (canonicalJson(prev) === canonicalJson(next)) return text;
  const clean = Object.fromEntries(Object.entries(next).filter(([, v]) => v !== undefined));
  return Object.keys(clean).length === 0 ? "" : stringify(clean);
}
