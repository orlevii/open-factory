import { canonicalJson } from "@open-factory/shared";
import { type Document, isMap, parseDocument } from "yaml";
import { isRec } from "./tolerant";

type Rec = Record<string, unknown>;

/** A YAML file's top-level mapping, `{}` for an empty file, or null when it doesn't parse or isn't a mapping. */
export function readYamlRecord(text: string): Rec | null {
  const doc = parseDocument(text);
  if (doc.errors.length) return null;
  const v: unknown = doc.toJS();
  return v === null || v === undefined ? {} : isRec(v) ? v : null;
}

/**
 * Applies `update` to the file's top-level mapping through the YAML Document, so comments, key order and every key the
 * update left alone survive: only the keys whose value changed are set or deleted. Text that doesn't parse as a mapping
 * is returned as is (Raw is where it gets fixed).
 */
export function writeYamlRecord(text: string, update: (prev: Rec) => Rec): string {
  const prev = readYamlRecord(text);
  if (!prev) return text;
  const next = update(prev);
  // Unparsed typing: the contents are rebuilt and set from plain values.
  const doc = parseDocument(text) as unknown as Document;
  if (!isMap(doc.contents)) doc.contents = doc.createNode({});
  const map = doc.contents;
  if (!isMap(map)) return text;
  let changed = false;
  for (const key of new Set([...Object.keys(prev), ...Object.keys(next)])) {
    const want = Object.hasOwn(next, key) ? next[key] : undefined;
    if (want === undefined) {
      if (map.has(key)) {
        map.delete(key);
        changed = true;
      }
    } else if (!Object.hasOwn(prev, key) || canonicalJson(prev[key]) !== canonicalJson(want)) {
      map.set(key, doc.createNode(want));
      changed = true;
    }
  }
  return changed ? doc.toString({ lineWidth: 0 }) : text;
}
